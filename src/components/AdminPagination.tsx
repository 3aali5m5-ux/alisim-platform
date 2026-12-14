import React from 'react';
import { ChevronRight, ChevronLeft } from 'lucide-react';
import { AppLanguage } from '../types';

interface AdminPaginationProps {
  totalItems: number;
  currentPage: number;
  pageSize?: number;
  onPageChange: (page: number) => void;
  itemLabel?: string;
  lang?: AppLanguage;
  pageSizeOptions?: number[];
  onPageSizeChange?: (size: number) => void;
}

export const AdminPagination: React.FC<AdminPaginationProps> = ({
  totalItems,
  currentPage,
  pageSize = 10,
  onPageChange,
  itemLabel = 'عنصر',
  lang = 'ar',
  pageSizeOptions,
  onPageSizeChange,
}) => {
  const totalPages = Math.max(1, Math.ceil(totalItems / pageSize));
  if (totalItems === 0) return null;

  const isRtl = lang === 'ar';
  const safePage = Math.min(Math.max(1, currentPage), totalPages);
  const startIdx = (safePage - 1) * pageSize + 1;
  const endIdx = Math.min(totalItems, safePage * pageSize);

  const labels =
    lang === 'en'
      ? {
          showing: 'Showing',
          of: 'of',
          page: 'Page',
          prev: 'Previous',
          next: 'Next',
          perPage: 'Per page:',
        }
      : lang === 'tr'
      ? {
          showing: 'Gösterilen',
          of: '/',
          page: 'Sayfa',
          prev: 'Önceki',
          next: 'Sonraki',
          perPage: 'Sayfa başına:',
        }
      : {
          showing: 'عرض',
          of: 'من أصل',
          page: 'صفحة',
          prev: 'السابق',
          next: 'التالي',
          perPage: 'لكل صفحة:',
        };

  // Build smart compact page list with ellipses
  const buildPages = (): (number | 'ellipsis-left' | 'ellipsis-right')[] => {
    if (totalPages <= 7) {
      return Array.from({ length: totalPages }, (_, i) => i + 1);
    }
    const pages: (number | 'ellipsis-left' | 'ellipsis-right')[] = [1];
    if (safePage > 3) pages.push('ellipsis-left');
    const winStart = Math.max(2, safePage - 1);
    const winEnd = Math.min(totalPages - 1, safePage + 1);
    for (let p = winStart; p <= winEnd; p++) {
      pages.push(p);
    }
    if (safePage < totalPages - 2) pages.push('ellipsis-right');
    pages.push(totalPages);
    return pages;
  };

  const pages = buildPages();

  return (
    <div className="pt-3 mt-2 border-t border-white/10 flex flex-col sm:flex-row sm:flex-wrap sm:items-center sm:justify-between gap-2.5 text-[11px] min-w-0">
      <div className="flex flex-wrap items-center justify-between sm:justify-start gap-2 sm:gap-3 min-w-0">
        <div className="text-slate-400 font-mono tabular-nums break-words">
          {labels.showing} <strong className="text-white">{startIdx}</strong>–
          <strong className="text-white">{endIdx}</strong> {labels.of}{' '}
          <strong className="text-cyan-300">{totalItems}</strong> {itemLabel} ({labels.page}{' '}
          {safePage} / {totalPages})
        </div>

        {pageSizeOptions && pageSizeOptions.length > 0 && onPageSizeChange && (
          <div className="flex items-center gap-1.5 text-slate-400 shrink-0">
            <span>{labels.perPage}</span>
            <select
              value={pageSize}
              onChange={(e) => onPageSizeChange(Number(e.target.value))}
              className="px-2 py-1 rounded-lg bg-[#070A12] border border-white/15 text-white font-mono text-[11px] focus:outline-none focus:border-cyan-400 cursor-pointer"
            >
              {pageSizeOptions.map((opt) => (
                <option key={opt} value={opt}>
                  {opt}
                </option>
              ))}
            </select>
          </div>
        )}
      </div>

      <div className="flex items-center justify-center sm:justify-end gap-1 flex-wrap min-w-0">
        <button
          type="button"
          disabled={safePage <= 1}
          onClick={() => onPageChange(safePage - 1)}
          className="px-2 sm:px-2.5 py-1.5 rounded-lg bg-white/5 hover:bg-white/10 border border-white/10 text-slate-200 font-bold flex items-center gap-1 cursor-pointer disabled:opacity-35 disabled:cursor-not-allowed shrink-0"
        >
          {isRtl ? <ChevronRight className="w-3.5 h-3.5" /> : <ChevronLeft className="w-3.5 h-3.5" />}
          <span>{labels.prev}</span>
        </button>

        {pages.map((item) =>
          typeof item === 'string' ? (
            <span key={item} className="px-1 text-slate-500 font-mono">
              ...
            </span>
          ) : (
            <button
              key={item}
              type="button"
              onClick={() => onPageChange(item)}
              className={`min-w-[28px] sm:min-w-[30px] h-[28px] sm:h-[30px] px-1.5 sm:px-2 rounded-lg font-mono font-extrabold transition-colors cursor-pointer shrink-0 ${
                item === safePage
                  ? 'bg-gradient-to-l from-indigo-600 to-cyan-600 text-white shadow-sm'
                  : 'bg-white/5 hover:bg-white/10 border border-white/10 text-slate-300'
              }`}
            >
              {item}
            </button>
          )
        )}

        <button
          type="button"
          disabled={safePage >= totalPages}
          onClick={() => onPageChange(safePage + 1)}
          className="px-2 sm:px-2.5 py-1.5 rounded-lg bg-white/5 hover:bg-white/10 border border-white/10 text-slate-200 font-bold flex items-center gap-1 cursor-pointer disabled:opacity-35 disabled:cursor-not-allowed shrink-0"
        >
          <span>{labels.next}</span>
          {isRtl ? <ChevronLeft className="w-3.5 h-3.5" /> : <ChevronRight className="w-3.5 h-3.5" />}
        </button>
      </div>
    </div>
  );
};

