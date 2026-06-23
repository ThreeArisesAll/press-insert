import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { Icon, Folder } from "../../../../components/Icon";
import { getLibraries } from "../../../../api/libraries";
import { getContentsBulk } from "../../../../api/contents";
import type { Content, Library } from "../../../../types";
import { CONTENT_TYPE } from "../../../../constants/contentType";
import { STYLES } from "../constants";
import { Card, Pill, SectionTitle } from "./shared";

export interface LibraryContentOverviewProps {
  onOpenImportExportWizard: () => void;
}

export function LibraryContentOverview({ onOpenImportExportWizard }: LibraryContentOverviewProps) {
  const { t } = useTranslation();
  const [libraries, setLibraries] = useState<Library[]>([]);
  const [contents, setContents] = useState<Content[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState(false);
  const requestSeqRef = useRef(0);

  const refresh = useCallback(() => {
    const requestSeq = ++requestSeqRef.current;
    setLoading(true);
    setError(false);

    getLibraries()
      .then((fetchedLibraries) => {
        if (requestSeq !== requestSeqRef.current) return;
        setLibraries(fetchedLibraries);
        return getContentsBulk(fetchedLibraries.map((library) => library.id));
      })
      .then((fetchedContents) => {
        if (requestSeq !== requestSeqRef.current) return;
        setContents(fetchedContents ?? []);
        setError(false);
      })
      .catch((err) => {
        if (requestSeq !== requestSeqRef.current) return;
        console.error("[library-content-overview] failed to load data", err);
        setError(true);
      })
      .finally(() => {
        if (requestSeq !== requestSeqRef.current) return;
        setLoading(false);
      });
  }, []);

  useEffect(() => {
    refresh();
  }, [refresh]);

  const stats = useMemo(() => {
    const totalLibraries = libraries.length;
    const clipboardLibraries = libraries.filter((library) => library.library_type === "clipboard").length;
    const customLibraries = libraries.filter((library) => library.library_type === "custom").length;
    const totalContents = contents.length;
    const textContents = contents.filter((content) => content.content_type === CONTENT_TYPE.TEXT).length;
    const urlContents = contents.filter((content) => content.content_type === CONTENT_TYPE.URL).length;
    const fileContents = contents.filter((content) => content.content_type === CONTENT_TYPE.FILE).length;
    return {
      totalLibraries,
      clipboardLibraries,
      customLibraries,
      totalContents,
      textContents,
      urlContents,
      fileContents,
    };
  }, [libraries, contents]);

  return (
    <div className={STYLES.aiCard}>
      <div className="flex items-center justify-between mb-4">
        <SectionTitle>{t("settings.libraryOverview.title")}</SectionTitle>
        {error && (
          <button
            type="button"
            onClick={refresh}
            className="inline-flex items-center gap-1 text-xs text-foreground hover:text-primary transition-colors duration-200"
          >
            <Icon name="refresh" size={12} />
            {t("overview.historyRetry")}
          </button>
        )}
      </div>

      {error ?
        <div className="rounded-lg bg-background p-4 border border-border/20 text-xs text-destructive">
          {t("settings.libraryOverview.loadFailed")}
        </div>
      : <div className="grid grid-cols-1 md:grid-cols-2 gap-2">
          <SummaryCard
            icon="archive"
            label={t("settings.libraryOverview.libraries")}
            value={loading ? "—" : stats.totalLibraries.toLocaleString()}
            loading={loading}
          >
            <Pill size="sm" tone="default">
              {t("settings.libraryOverview.clipboardLibraries", { count: stats.clipboardLibraries })}
            </Pill>
            <Pill size="sm" tone="outline">
              {t("settings.libraryOverview.customLibraries", { count: stats.customLibraries })}
            </Pill>
          </SummaryCard>

          <SummaryCard
            icon="doc"
            label={t("settings.libraryOverview.contents")}
            value={loading ? "—" : stats.totalContents.toLocaleString()}
            loading={loading}
          >
            <Pill size="sm" tone="default">
              {t("settings.libraryOverview.textContents", { count: stats.textContents })}
            </Pill>
            <Pill size="sm" tone="outline">
              {t("settings.libraryOverview.urlContents", { count: stats.urlContents })}
            </Pill>
            <Pill size="sm" tone="outline">
              {t("settings.libraryOverview.fileContents", { count: stats.fileContents })}
            </Pill>
          </SummaryCard>
        </div>
      }

      <button
        type="button"
        onClick={onOpenImportExportWizard}
        className={`px-3 py-2 mt-4 w-full inline-flex items-center justify-center gap-1 ${STYLES.actionButton} bg-background hover:bg-primary text-foreground border border-border/20 transition-colors duration-200 perfect-flat`}
      >
        <Folder className="h-4 w-4" />
        {t("settings.importExport")}
      </button>
    </div>
  );
}

interface SummaryCardProps {
  icon: string;
  label: string;
  value: string;
  loading: boolean;
  children: React.ReactNode;
}

function SummaryCard({ icon, label, value, loading, children }: SummaryCardProps) {
  return (
    <Card className="flex flex-col gap-2 !bg-background">
      <div className="flex items-center gap-1 text-foreground">
        <Icon name={icon} size={14} />
        <span className="text-sm">{label}</span>
      </div>
      <div className={`text-2xl font-semibold ${loading ? "text-foreground" : "text-secondary"}`}>{value}</div>
      <div className="flex flex-wrap gap-2">{children}</div>
    </Card>
  );
}
