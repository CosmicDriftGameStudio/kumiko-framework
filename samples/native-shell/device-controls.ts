import type {
  BiometricResult,
  DeviceFile,
  NativeAudioPlayer,
  NativeAudioPlayerState,
  NativeAudioRecording,
  NativeBiometrics,
  NativeFileStore,
  NativeNetwork,
  NativeSystemControls,
} from "@cosmicdrift/kumiko-renderer/native";
import { androidSystemControls } from "@cosmicdrift/kumiko-renderer/native-android";
import { iosSplitControls, iosSystemControls } from "@cosmicdrift/kumiko-renderer/native-ios";
import { viewDocument, viewDocuments } from "@react-native-documents/viewer";
import {
  AudioModule,
  createAudioPlayer as createExpoAudioPlayer,
  type RecordingOptions,
  requestRecordingPermissionsAsync,
  setAudioModeAsync,
} from "expo-audio";
import * as Clipboard from "expo-clipboard";
import * as DocumentPicker from "expo-document-picker";
import { Directory, File, Paths } from "expo-file-system";
import * as ImagePicker from "expo-image-picker";
import * as LocalAuthentication from "expo-local-authentication";
import * as Network from "expo-network";
import * as Notifications from "expo-notifications";
import * as SecureStore from "expo-secure-store";
import * as Sharing from "expo-sharing";
import { Platform } from "react-native";
import { assertValidStoreName, isValidStoreName } from "./src/file-store-name";

const ANY_FILE = "*/*";
const IMAGE_QUALITY = 0.8;

const MIME_BY_EXTENSION: Readonly<Record<string, string>> = {
  pdf: "application/pdf",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  png: "image/png",
  gif: "image/gif",
  webp: "image/webp",
  heic: "image/heic",
  m4a: "audio/mp4",
  mp3: "audio/mpeg",
  wav: "audio/wav",
  aac: "audio/aac",
  txt: "text/plain",
  csv: "text/csv",
  json: "application/json",
  zip: "application/zip",
  doc: "application/msword",
  docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  xls: "application/vnd.ms-excel",
  xlsx: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
};

// The field definition lists extensions ("pdf") or MIME types; the system picker only takes MIME types.
function mimeTypesOf(accept: readonly string[] | undefined): string | string[] {
  if (accept === undefined || accept.length === 0) return ANY_FILE;
  const types = accept.map((entry) =>
    entry.includes("/")
      ? entry
      : (MIME_BY_EXTENSION[entry.replace(/^\./, "").toLowerCase()] ?? ANY_FILE),
  );
  return types.includes(ANY_FILE) ? ANY_FILE : types;
}

function deviceFileOf(asset: ImagePicker.ImagePickerAsset): DeviceFile {
  return {
    uri: asset.uri,
    name: asset.fileName ?? "photo.jpg",
    ...(asset.mimeType !== undefined && { mimeType: asset.mimeType }),
    ...(asset.fileSize !== undefined && { size: asset.fileSize }),
  };
}

const pickDocuments: NonNullable<NativeSystemControls["pickDocuments"]> = async ({
  accept,
  multiple,
}) => {
  const result = await DocumentPicker.getDocumentAsync({
    type: mimeTypesOf(accept),
    multiple,
    copyToCacheDirectory: true,
  });
  if (result.canceled) return [];
  return result.assets.map((asset) => ({
    uri: asset.uri,
    name: asset.name,
    ...(asset.mimeType !== undefined && { mimeType: asset.mimeType }),
    ...(asset.size !== undefined && { size: asset.size }),
  }));
};

const pickImage: NonNullable<NativeSystemControls["pickImage"]> = async ({ source }) => {
  const options: ImagePicker.ImagePickerOptions = {
    mediaTypes: ["images"],
    quality: IMAGE_QUALITY,
    // iPhone photos are HEIC, which the server refuses; this has the system hand them over as JPEG.
    preferredAssetRepresentationMode:
      ImagePicker.UIImagePickerPreferredAssetRepresentationMode.Compatible,
  };
  if (source === "camera") {
    const permission = await ImagePicker.requestCameraPermissionsAsync();
    if (!permission.granted) return undefined;
  }
  const result =
    source === "camera"
      ? await ImagePicker.launchCameraAsync(options)
      : await ImagePicker.launchImageLibraryAsync(options);
  const [asset] = result.assets ?? [];
  return result.canceled || asset === undefined ? undefined : deviceFileOf(asset);
};

// The name comes from the uploader; path separators or ".." would place the download outside the cache.
function cacheFileNameOf(name: string): string {
  const base = name.split(/[/\\]/).pop() ?? "";
  return base === "" || base === "." || base === ".." ? "file" : base;
}

type FileToOpen = Parameters<NonNullable<NativeSystemControls["openFile"]>>[0];

async function downloadToCache(file: FileToOpen): Promise<File> {
  return File.downloadFileAsync(file.url, new File(Paths.cache, cacheFileNameOf(file.name)), {
    headers: file.headers,
    idempotent: true,
  });
}

// Photos of one field can share a file name, so each gets its own folder; a failed download leaves out only that photo.
// Emptied before each use, so at most the last photos looked at stay on the device.
async function downloadSiblingsToCache(
  siblings: readonly FileToOpen[],
): Promise<readonly { readonly source: FileToOpen; readonly downloaded: File }[]> {
  const preview = new Directory(Paths.cache, "preview");
  if (preview.exists) preview.delete();
  const results = await Promise.all(
    siblings.map(async (source, index) => {
      try {
        const folder = new Directory(preview, `${index}`);
        folder.create({ idempotent: true, intermediates: true });
        const downloaded = await File.downloadFileAsync(
          source.url,
          new File(folder, cacheFileNameOf(source.name)),
          { headers: source.headers, idempotent: true },
        );
        return { source, downloaded };
      } catch {
        return undefined;
      }
    }),
  );
  return results.filter((result) => result !== undefined);
}

async function viewSiblings(file: FileToOpen, siblings: readonly FileToOpen[]): Promise<boolean> {
  const downloads = await downloadSiblingsToCache(siblings);
  const startIndex = downloads.findIndex(({ source }) => source.url === file.url);
  if (startIndex < 0) return false;
  await viewDocuments({
    uris: downloads.map(({ downloaded }) => downloaded.uri),
    startIndex,
    presentationStyle: "fullScreen",
  });
  return true;
}

const openFile: NonNullable<NativeSystemControls["openFile"]> = async (file, options) => {
  const siblings = options?.siblings ?? (file.mimeType?.startsWith("image/") ? [file] : []);
  // A picture always goes this way, even alone: the plain preview opens it with its close button hidden.
  if (Platform.OS === "ios" && siblings.length > 0) {
    try {
      if (await viewSiblings(file, siblings)) return;
    } catch {
      // Falls through to the single-file path below, which downloads again and can share.
    }
  }
  const downloaded = await downloadToCache(file);
  try {
    // iOS shows its preview; Android hands the file to the app that shows this kind, e.g. Photos.
    await viewDocument({
      uri: downloaded.uri,
      presentationStyle: "fullScreen",
      ...(file.mimeType !== undefined && { mimeType: file.mimeType }),
    });
    return;
  } catch {
    // Nothing on the device shows this kind of file; sharing still hands it to an app that takes it.
  }
  await Sharing.shareAsync(downloaded.uri, {
    ...(file.mimeType !== undefined && { mimeType: file.mimeType }),
  });
};

const METER_FLOOR_DB = -60;
const SPEECH_BIT_RATE = 64_000;

// Mono AAC at 64 kbit/s: enough for speech, about 0.5 MB a minute. The iOS encoder refuses this bit rate at low sample rates.
const SPEECH_RECORDING: RecordingOptions = {
  extension: ".m4a",
  sampleRate: 44_100,
  numberOfChannels: 1,
  bitRate: SPEECH_BIT_RATE,
  android: { outputFormat: "mpeg4", audioEncoder: "aac" },
  ios: {
    outputFormat: "aac ",
    audioQuality: 64,
    linearPCMBitDepth: 16,
    linearPCMIsBigEndian: false,
    linearPCMIsFloat: false,
  },
  web: { mimeType: "audio/webm", bitsPerSecond: SPEECH_BIT_RATE },
};
const RECORDING_MIME = "audio/mp4";

// The recorder constructor takes flattened options (what useAudioRecorder builds internally). A preset
// passed as is leaves the iOS codec unset and the recording falls back to uncompressed LPCM.
function platformRecordingOptions(preset: RecordingOptions): Partial<RecordingOptions> {
  const { extension, sampleRate, numberOfChannels, bitRate } = preset;
  return {
    extension,
    sampleRate,
    numberOfChannels,
    bitRate,
    isMeteringEnabled: true,
    ...(Platform.OS === "ios" ? preset.ios : preset.android),
  };
}

async function startAudioRecording(): Promise<NativeAudioRecording | undefined> {
  const permission = await requestRecordingPermissionsAsync();
  if (!permission.granted) return undefined;
  await setAudioModeAsync({ allowsRecording: true, playsInSilentMode: true });
  const recorder = new AudioModule.AudioRecorder(platformRecordingOptions(SPEECH_RECORDING));
  try {
    await recorder.prepareToRecordAsync();
    recorder.record();
  } catch (cause) {
    recorder.release();
    await setAudioModeAsync({ allowsRecording: false });
    throw cause;
  }
  const finish = async (): Promise<string | null> => {
    await recorder.stop();
    await setAudioModeAsync({ allowsRecording: false });
    const { uri } = recorder;
    // The native recorder holds the microphone session until it is released; the uri stays valid.
    recorder.release();
    return uri;
  };
  return {
    level: () => {
      const metering = recorder.getStatus().metering;
      if (metering === undefined) return 0;
      return Math.min(1, Math.max(0, (metering - METER_FLOOR_DB) / -METER_FLOOR_DB));
    },
    stop: async () => {
      const uri = await finish();
      if (uri === null) throw new Error("The recording left no file");
      return { uri, name: `aufnahme-${Date.now()}.m4a`, mimeType: RECORDING_MIME };
    },
    cancel: async () => {
      const uri = await finish();
      if (uri !== null) new File(uri).delete();
    },
  };
}

const createAudioPlayer: NonNullable<NativeSystemControls["createAudioPlayer"]> = ({
  url,
  headers,
}): NativeAudioPlayer => {
  const player = createExpoAudioPlayer({ uri: url, headers });
  const listeners = new Set<(state: NativeAudioPlayerState) => void>();
  const stateOf = (): NativeAudioPlayerState => ({
    playing: player.playing,
    // The player reports 0 until the file has loaded.
    durationSeconds: player.duration > 0 ? player.duration : undefined,
    positionSeconds: player.currentTime,
  });
  return {
    play: () => {
      void setAudioModeAsync({ playsInSilentMode: true }).then(() => player.play());
    },
    pause: () => player.pause(),
    // A paused player sends no status event on Android after a jump, so the new position is reported here.
    seekTo: (seconds) => {
      void player.seekTo(seconds).then(() => {
        for (const listener of listeners) listener(stateOf());
      });
    },
    subscribe: (listener) => {
      listeners.add(listener);
      listener(stateOf());
      const subscription = player.addListener("playbackStatusUpdate", (status) => {
        if (status.didJustFinish) void player.seekTo(0);
        listener({
          playing: status.playing,
          durationSeconds: status.duration > 0 ? status.duration : undefined,
          positionSeconds: status.currentTime,
        });
      });
      return () => {
        listeners.delete(listener);
        subscription.remove();
      };
    },
    release: () => player.remove(),
  };
};

const secureStorage: NonNullable<NativeSystemControls["secureStorage"]> = {
  getItem: async (key) => (await SecureStore.getItemAsync(key)) ?? undefined,
  setItem: (key, value) =>
    SecureStore.setItemAsync(key, value, {
      keychainAccessible: SecureStore.WHEN_UNLOCKED_THIS_DEVICE_ONLY,
    }),
  removeItem: (key) => SecureStore.deleteItemAsync(key),
};

// Without a handler the system shows no banner while the app is in the foreground.
Notifications.setNotificationHandler({
  handleNotification: async () => ({
    shouldShowBanner: true,
    shouldShowList: true,
    shouldPlaySound: false,
    shouldSetBadge: false,
  }),
});

// A tap is reported by the live listener and again by getLastNotificationResponseAsync; each notification opens once.
const openedIdentifiers = new Set<string>();

// Server-sent `data` arrives empty when the push went out as a plain APNs payload; the fields then sit at the top of it.
function isPushTrigger(
  trigger: Notifications.NotificationTrigger | null,
): trigger is Notifications.PushNotificationTrigger {
  return trigger !== null && "type" in trigger && trigger.type === "push";
}

function dataOf(response: Notifications.NotificationResponse): Readonly<Record<string, unknown>> {
  const { content, trigger } = response.notification.request;
  const data: Readonly<Record<string, unknown>> = content.data ?? {};
  if (Object.keys(data).length > 0) return data;
  if (!isPushTrigger(trigger) || trigger.payload === undefined) return {};
  const { screen, id } = trigger.payload;
  return { ...(screen !== undefined && { screen }), ...(id !== undefined && { id }) };
}

const push: NonNullable<NativeSystemControls["push"]> = {
  isPermissionGranted: async () => (await Notifications.getPermissionsAsync()).granted,
  requestPermission: async () => {
    const current = await Notifications.getPermissionsAsync();
    if (current.granted) return true;
    if (!current.canAskAgain) return false;
    return (await Notifications.requestPermissionsAsync()).granted;
  },
  getDeviceToken: async () => {
    const token = await Notifications.getDevicePushTokenAsync();
    if (token.type !== "ios" && token.type !== "android") return undefined;
    return { platform: token.type, token: String(token.data) };
  },
  subscribeTokenChanged: (listener) => {
    const subscription = Notifications.addPushTokenListener((token) => {
      if (token.type !== "ios" && token.type !== "android") return;
      listener({ platform: token.type, token: String(token.data) });
    });
    return () => subscription.remove();
  },
  subscribeOpened: (listener) => {
    const open = (response: Notifications.NotificationResponse): void => {
      const identifier = response.notification.request.identifier;
      if (openedIdentifiers.has(identifier)) return;
      openedIdentifiers.add(identifier);
      listener(dataOf(response));
    };
    const subscription = Notifications.addNotificationResponseReceivedListener(open);
    void Notifications.getLastNotificationResponseAsync().then((response) => {
      if (response !== null) open(response);
    });
    return () => subscription.remove();
  },
};

// ---- Block: biometrics (copy as is; needs expo-local-authentication and NSFaceIDUsageDescription in app.json) ----

// Lockout and a failed attempt are not "unavailable": the lock page stays and the user can try again.
const UNAVAILABLE_ERRORS: ReadonlySet<string> = new Set([
  "not_enrolled",
  "not_available",
  "passcode_not_set",
]);

const biometrics: NativeBiometrics = {
  isAvailable: async () =>
    (await LocalAuthentication.getEnrolledLevelAsync()) !== LocalAuthentication.SecurityLevel.NONE,
  authenticate: async (reason): Promise<BiometricResult> => {
    const result = await LocalAuthentication.authenticateAsync({
      promptMessage: reason,
      disableDeviceFallback: false,
    });
    if (result.success) return "success";
    return UNAVAILABLE_ERRORS.has(result.error) ? "unavailable" : "cancelled";
  },
};

// ---- Block: network (copy as is; needs expo-network) ----

// Unknown counts as online: a send that fails is retried anyway.
function isOnlineState(state: Network.NetworkState): boolean {
  return state.isInternetReachable ?? state.isConnected ?? true;
}

const network: NativeNetwork = {
  isOnline: async () => isOnlineState(await Network.getNetworkStateAsync()),
  subscribe: (listener) => {
    const subscription = Network.addNetworkStateListener((state) => listener(isOnlineState(state)));
    return () => subscription.remove();
  },
};

// ---- Block: file store (copy as is; needs expo-file-system and src/file-store-name.ts) ----
// Backups: plugins/with-store-outside-backup.js marks this folder on iOS, allowBackup: false covers Android.

// The config plugin names the same folder.
const STORE_DIRECTORY = "kumiko-store";
const TEMPORARY_PREFIX = ".tmp-";

function storeDirectory(): Directory {
  const directory = new Directory(Paths.document, STORE_DIRECTORY);
  directory.create({ idempotent: true, intermediates: true });
  return directory;
}

function storeFile(name: string): File {
  assertValidStoreName(name);
  return new File(storeDirectory(), name);
}

function deviceFileOfStored(file: File, name: string): DeviceFile {
  return { uri: file.uri, name, ...(file.size !== null && { size: file.size }) };
}

// A crash between write and move leaves only the temporary file, never a half-written target.
async function replaceAtomically(
  name: string,
  fill: (temporary: File) => Promise<void>,
): Promise<File> {
  const target = storeFile(name);
  const temporary = new File(storeDirectory(), `${TEMPORARY_PREFIX}${name}`);
  if (temporary.exists) temporary.delete();
  try {
    await fill(temporary);
    await temporary.move(target, { overwrite: true });
  } catch (cause) {
    if (temporary.exists) temporary.delete();
    throw cause;
  }
  return target;
}

const fileStore: NativeFileStore = {
  readText: async (name) => {
    const file = storeFile(name);
    return file.exists ? file.text() : undefined;
  },
  writeText: async (name, text) => {
    await replaceAtomically(name, (temporary) => temporary.write(text));
  },
  importFile: async (name, sourceUri) => {
    const stored = await replaceAtomically(name, (temporary) =>
      new File(sourceUri).copy(temporary, { overwrite: true }),
    );
    return deviceFileOfStored(stored, name);
  },
  fileFor: async (name) => {
    const file = storeFile(name);
    return file.exists ? deviceFileOfStored(file, name) : undefined;
  },
  remove: async (name) => {
    const file = storeFile(name);
    if (file.exists) file.delete();
  },
  list: async () =>
    storeDirectory()
      .list()
      .filter((entry): entry is File => entry instanceof File)
      .map((entry) => entry.name)
      .filter(isValidStoreName),
};

const platformControls: NativeSystemControls =
  Platform.OS === "android" ? androidSystemControls : { ...iosSystemControls, ...iosSplitControls };

export const deviceControls: NativeSystemControls = {
  ...platformControls,
  copyText: async (text) => {
    await Clipboard.setStringAsync(text);
  },
  pickDocuments,
  pickImage,
  openFile,
  startAudioRecording,
  createAudioPlayer,
  secureStorage,
  push,
  biometrics,
  network,
  fileStore,
};
