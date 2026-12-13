import { isUuid } from "@cosmicdrift/kumiko-types/identifiers";
import { DownloadIcon, Maximize2 } from "lucide-react";
import { type ReactNode, useCallback, useEffect, useState } from "react";
import { useTranslation } from "../../index.ts";
import { cn } from "../lib/cn.ts";
import { FileThumbnail, fileOriginalUrl, useFileMeta } from "./file-thumbnail.tsx";
import { DefaultLightbox } from "./lightbox.tsx";

const SINGLE_PICTURE_HEIGHT = "h-80";
const MULTI_PICTURE_HEIGHT = "h-56";

// Each photo keeps its own aspect ratio; object-cover only bites when max-w-full
// clamps the width on a narrow screen, so nothing is stretched.
const PICTURE_CLASS = "w-auto min-w-32 max-w-full rounded-xl border-0 object-cover";

type NameReporter = (fileId: string, fileName: string) => void;

function GalleryItem({
  fileId,
  position,
  variant,
  heightClass,
  testId,
  onOpen,
  onName,
}: {
  readonly fileId: string;
  readonly position: number;
  readonly variant: string | undefined;
  readonly heightClass: string;
  readonly testId: string | undefined;
  readonly onOpen: (position: number) => void;
  readonly onName: NameReporter;
}): ReactNode {
  const t = useTranslation();
  const fileName = useFileMeta(fileId)?.fileName;
  useEffect(() => {
    if (fileName !== undefined) onName(fileId, fileName);
  }, [fileId, fileName, onName]);
  const label = fileName ?? fileId.slice(0, 8);
  return (
    <li className="flex max-w-full flex-col gap-1.5">
      <button
        type="button"
        aria-label={`${t("kumiko.field.file-list.view")}: ${label}`}
        onClick={() => onOpen(position)}
        className="group relative inline-flex max-w-full overflow-hidden rounded-xl shadow-sm outline-none transition-shadow hover:shadow-md focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 motion-reduce:transition-none"
      >
        <FileThumbnail
          fileId={fileId}
          className={cn(
            heightClass,
            PICTURE_CLASS,
            "transition-transform duration-300 group-hover:scale-[1.03] group-focus-visible:scale-[1.03] motion-reduce:transition-none motion-reduce:group-hover:scale-100 motion-reduce:group-focus-visible:scale-100",
          )}
          {...(variant !== undefined && { variant })}
          {...(testId !== undefined && { testId: `${testId}-image` })}
        />
        <span
          aria-hidden="true"
          className="pointer-events-none absolute right-2 bottom-2 flex size-8 items-center justify-center rounded-full bg-black/55 text-white opacity-80 transition-opacity group-hover:opacity-100 group-focus-visible:opacity-100 motion-reduce:transition-none"
        >
          <Maximize2 className="size-4" />
        </span>
      </button>
      <div className="flex min-w-0 items-center gap-1 text-muted-foreground text-xs">
        <span className="min-w-0 truncate">{label}</span>
        <DownloadLink
          fileId={fileId}
          fileName={label}
          className="ml-auto size-7 rounded-md text-muted-foreground hover:bg-accent hover:text-foreground max-md:size-9"
        />
      </div>
    </li>
  );
}

function DownloadLink({
  fileId,
  fileName,
  className,
}: {
  readonly fileId: string;
  readonly fileName: string;
  readonly className: string;
}): ReactNode {
  const t = useTranslation();
  return (
    <a
      href={fileOriginalUrl(fileId)}
      download={fileName}
      aria-label={t("kumiko.field.file-list.download")}
      title={t("kumiko.field.file-list.download")}
      className={cn(
        "inline-flex shrink-0 items-center justify-center focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
        className,
      )}
    >
      <DownloadIcon aria-hidden="true" className="size-4" />
    </a>
  );
}

/** The photos as list items, for the caller's list. */
export function FilePictureGallery({
  fileIds,
  variant,
  testId,
}: {
  readonly fileIds: readonly string[];
  readonly variant: string | undefined;
  readonly testId: string | undefined;
}): ReactNode {
  const [openIndex, setOpenIndex] = useState<number | null>(null);
  const [names, setNames] = useState<Readonly<Record<string, string>>>({});
  const reportName = useCallback<NameReporter>((fileId, fileName) => {
    setNames((previous) =>
      previous[fileId] === fileName ? previous : { ...previous, [fileId]: fileName },
    );
  }, []);

  const pictureIds = fileIds.filter(isUuid);
  const heightClass = pictureIds.length > 1 ? MULTI_PICTURE_HEIGHT : SINGLE_PICTURE_HEIGHT;
  const images = pictureIds.map((fileId) => ({
    src: fileOriginalUrl(fileId),
    alt: names[fileId] ?? fileId.slice(0, 8),
  }));
  const current = openIndex === null ? undefined : pictureIds[openIndex];

  return (
    <>
      {fileIds.map((fileId) =>
        isUuid(fileId) ? (
          <GalleryItem
            key={fileId}
            fileId={fileId}
            position={pictureIds.indexOf(fileId)}
            variant={variant}
            heightClass={heightClass}
            testId={testId !== undefined ? `${testId}-${fileId}` : undefined}
            onOpen={setOpenIndex}
            onName={reportName}
          />
        ) : (
          <li key={fileId}>
            <span className="text-sm">{fileId}</span>
          </li>
        ),
      )}
      {openIndex !== null && current !== undefined && (
        <DefaultLightbox
          open
          onOpenChange={(open) => {
            if (!open) setOpenIndex(null);
          }}
          images={images}
          index={openIndex}
          onIndexChange={setOpenIndex}
          actions={
            <DownloadLink
              fileId={current}
              fileName={names[current] ?? ""}
              className="size-9 rounded-full border border-border bg-card text-foreground hover:bg-accent"
            />
          }
          {...(testId !== undefined && { testId: `${testId}-lightbox` })}
        />
      )}
    </>
  );
}
