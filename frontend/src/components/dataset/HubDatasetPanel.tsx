import React from "react";
import { AlertCircle, CloudDownload, Download, ExternalLink, Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { DatasetDownload } from "@/hooks/useDatasetDownload";
import { formatBytes } from "@/lib/datasetApi";

interface HubDatasetPanelProps {
  repoId: string;
  download: DatasetDownload;
  onDownload: () => void;
  onOpenViewer: () => void;
}

/**
 * Shown in the dataset browser for a dataset that is on the Hub but not on disk:
 * download it here to browse, replay, edit or extend it, or view it on the Hub.
 */
const HubDatasetPanel: React.FC<HubDatasetPanelProps> = ({ repoId, download, onDownload, onOpenViewer }) => {
  const busy = download.state === "starting" || download.state === "downloading";
  const percent =
    download.state === "downloading" && download.totalBytes > 0
      ? Math.min(100, Math.round((download.downloadedBytes / download.totalBytes) * 100))
      : 0;

  return (
    <div className="rounded-lg border border-gray-800 bg-gray-950 p-10 text-center">
      <CloudDownload className="mx-auto mb-3 h-8 w-8 text-gray-600" />
      <p className="text-sm text-gray-300">
        <span className="font-medium text-white">{repoId}</span> is not in the local LeRobot cache.
      </p>
      <p className="mx-auto mt-1 max-w-md text-xs text-gray-500">
        Download it to browse its episodes, replay them on the arm, edit tasks or record more episodes.
      </p>

      {download.state === "downloading" && (
        <div className="mx-auto mt-5 max-w-sm">
          <div
            role="progressbar"
            aria-label={`Downloading ${repoId}`}
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={percent}
            className="h-1.5 overflow-hidden rounded-full bg-gray-800"
          >
            <div className="h-full bg-orange-500 transition-[width]" style={{ width: `${percent}%` }} />
          </div>
          <p className="mt-2 text-xs tabular-nums text-gray-500">
            {formatBytes(download.downloadedBytes)} of {formatBytes(download.totalBytes)}
          </p>
        </div>
      )}

      {download.state === "failed" && (
        <div className="mx-auto mt-5 flex max-w-lg items-start gap-2 rounded-md border border-red-900/50 bg-red-950/30 p-3 text-left">
          <AlertCircle className="mt-0.5 h-4 w-4 flex-none text-red-400" />
          <p className="whitespace-pre-wrap break-words text-xs text-red-300">{download.error}</p>
        </div>
      )}

      <div className="mt-5 flex flex-wrap justify-center gap-2">
        <Button
          size="sm"
          onClick={onDownload}
          disabled={busy}
          className="h-9 gap-1.5 bg-orange-500 text-xs text-white hover:bg-orange-600"
        >
          {busy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Download className="h-3.5 w-3.5" />}
          {busy ? "Downloading…" : download.state === "failed" ? "Try again" : "Download"}
        </Button>
        <Button
          variant="outline"
          size="sm"
          onClick={onOpenViewer}
          className="h-9 gap-1.5 border-gray-800 bg-gray-950 text-xs text-gray-300 hover:bg-gray-900"
        >
          <ExternalLink className="h-3.5 w-3.5" />
          View on the Hub
        </Button>
      </div>
    </div>
  );
};

export default HubDatasetPanel;
