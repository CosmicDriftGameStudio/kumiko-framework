import type { DeviceFile, NativeSystemControls } from "@cosmicdrift/kumiko-renderer/native";
import * as Clipboard from "expo-clipboard";
import * as DocumentPicker from "expo-document-picker";
import { File, Paths } from "expo-file-system";
import * as ImagePicker from "expo-image-picker";
import * as Sharing from "expo-sharing";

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

const openFile: NonNullable<NativeSystemControls["openFile"]> = async (file) => {
  const target = new File(Paths.cache, cacheFileNameOf(file.name));
  const downloaded = await File.downloadFileAsync(file.url, target, {
    headers: file.headers,
    idempotent: true,
  });
  await Sharing.shareAsync(downloaded.uri, {
    ...(file.mimeType !== undefined && { mimeType: file.mimeType }),
  });
};

export const deviceControls: NativeSystemControls = {
  copyText: async (text) => {
    await Clipboard.setStringAsync(text);
  },
  pickDocuments,
  pickImage,
  openFile,
};
