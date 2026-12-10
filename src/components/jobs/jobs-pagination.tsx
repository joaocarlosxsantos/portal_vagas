"use client";

import { useT } from "@/i18n/client";

interface JobsPaginationProps {
  hasMore: boolean;
  nextCursor: string | null;
  loadingMore: boolean;
  onLoadMore: (cursor: string) => void;
}

export function JobsPagination({
  hasMore,
  nextCursor,
  loadingMore,
  onLoadMore,
}: JobsPaginationProps) {
  const t = useT();

  if (!hasMore || !nextCursor) {
    return null;
  }

  return (
    <div className="load-more-wrap">
      <button
        type="button"
        className="portal-btn portal-btn--secondary"
        disabled={loadingMore}
        onClick={() => onLoadMore(nextCursor)}
      >
        {loadingMore
          ? t("jobs.pagination.loadingMore")
          : t("jobs.pagination.loadMore")}
      </button>
    </div>
  );
}
