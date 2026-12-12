"use client";

import { useT } from "@/i18n/client";

interface JobsPaginationProps {
  hasMore: boolean;
  nextCursor: string | null;
  loadingMore: boolean;
  itemsCount?: number;
  onLoadMore: (cursor: string) => void;
}

export function JobsPagination({
  hasMore,
  nextCursor,
  loadingMore,
  itemsCount,
  onLoadMore,
}: JobsPaginationProps) {
  const t = useT();

  if (!hasMore || !nextCursor) {
    return null;
  }

  const idleLabel =
    typeof itemsCount === "number" && itemsCount > 0
      ? t("jobs.pagination.loadMoreWithCount", { count: itemsCount })
      : t("jobs.pagination.loadMore");

  return (
    <div className="load-more-wrap">
      <button
        type="button"
        className="portal-btn portal-btn--secondary"
        disabled={loadingMore}
        onClick={() => onLoadMore(nextCursor)}
      >
        {loadingMore ? t("jobs.pagination.loadingMore") : idleLabel}
      </button>
    </div>
  );
}
