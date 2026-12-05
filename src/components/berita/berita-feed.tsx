'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import {
  ArrowRight,
  Calendar,
  ExternalLink,
  Newspaper,
  Search,
  User,
  X,
} from 'lucide-react';
import type { PostItem } from '@/types/database';
import { EmptyState, NoSearchResultState } from '@/components/ui/state-views';
import {
  prepareRichTextHtmlForRender,
  stripHtmlToPlainText,
} from '@/lib/security/rich-text';
import { useFocusTrap } from '@/lib/hooks/use-focus-trap';

const PAGE_SIZE = 9;

function isSafeImageSrc(rawUrl?: string | null): string | null {
  const trimmed = rawUrl?.trim();
  if (!trimmed) return null;
  if (
    (trimmed.startsWith('/') && !trimmed.startsWith('//')) ||
    /^data:image\/(?:png|jpeg|jpg|webp|gif|svg\+xml|x-icon|vnd\.microsoft\.icon);base64,/i.test(
      trimmed
    )
  ) {
    return trimmed;
  }
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol === 'https:' || parsed.protocol === 'http:') {
      return trimmed;
    }
    return null;
  } catch {
    return null;
  }
}

function formatCategoryLabel(category: string | null | undefined): string {
  if (!category) return 'Umum';
  return category.replace(/_/g, ' ');
}

function getCategoryBadgeClass(category: string | null | undefined): string {
  const norm = (category || '').toUpperCase();
  if (norm.includes('PENGUMUMAN')) {
    return 'bg-amber-50 text-amber-800 border-amber-200/80';
  }
  if (norm.includes('ARTIKEL') || norm.includes('OPINI')) {
    return 'bg-sky-50 text-sky-800 border-sky-200/80';
  }
  if (norm.includes('PRESTASI') || norm.includes('KARYA')) {
    return 'bg-violet-50 text-violet-800 border-violet-200/80';
  }
  return 'bg-emerald-50 text-emerald-700 border-emerald-200/80';
}

function formatPublishedDate(dateStr: string | null | undefined): string {
  if (!dateStr) return '';
  const parsed = new Date(dateStr);
  if (Number.isNaN(parsed.getTime())) return '';
  return parsed.toLocaleDateString('id-ID', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    timeZone: 'Asia/Jakarta',
  });
}

function buildExcerpt(post: PostItem, maxLength = 145): string {
  const cleaned = stripHtmlToPlainText(post.excerpt || post.content)
    .replace(/[#*_`>~]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (!cleaned) return 'Tidak ada ringkasan artikel.';
  if (cleaned.length <= maxLength) return cleaned;
  const truncated = cleaned.slice(0, maxLength).replace(/\s+\S*$/, '').trim();
  return `${truncated || cleaned.slice(0, maxLength).trim()}…`;
}

export function BeritaFeed({ posts }: { posts: PostItem[] }) {
  const [selectedCategory, setSelectedCategory] = useState<string>('ALL');
  const [searchQuery, setSearchQuery] = useState('');
  const [selectedTag, setSelectedTag] = useState<string>('ALL');
  const [visibleCount, setVisibleCount] = useState(PAGE_SIZE);
  const [activePostId, setActivePostId] = useState<string | null>(null);
  const [brokenImages, setBrokenImages] = useState<Record<string, boolean>>({});
  const modalRef = useRef<HTMLDivElement | null>(null);
  const backdropPointerDownRef = useRef(false);

  const activePost = useMemo(
    () => (activePostId ? posts.find((item) => item.id === activePostId) || null : null),
    [posts, activePostId]
  );

  useFocusTrap(modalRef, Boolean(activePost));

  function openPostModal(post: PostItem) {
    setActivePostId(post.id);
  }

  function closePostModal() {
    setActivePostId(null);
  }

  useEffect(() => {
    if (!activePost) return;
    const html = document.documentElement;
    const body = document.body;
    const prevHtmlOverflow = html.style.overflow;
    const prevBodyOverflow = body.style.overflow;
    html.style.overflow = 'hidden';
    body.style.overflow = 'hidden';

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setActivePostId(null);
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => {
      html.style.overflow = prevHtmlOverflow === 'hidden' ? '' : prevHtmlOverflow;
      body.style.overflow = prevBodyOverflow === 'hidden' ? '' : prevBodyOverflow;
      window.removeEventListener('keydown', handleKeyDown);
    };
  }, [activePost]);

  const indexedPosts = useMemo(
    () =>
      posts.map((post) => ({
        post,
        category: (post.category || '').trim(),
        plainTitle: stripHtmlToPlainText(post.title),
        excerptText: buildExcerpt(post),
        searchBlob: [
          stripHtmlToPlainText(post.title),
          stripHtmlToPlainText(post.excerpt),
          stripHtmlToPlainText(post.content),
          post.author_display_name || '',
          ...(Array.isArray(post.tags) ? post.tags : []),
        ]
          .join(' ')
          .toLowerCase(),
      })),
    [posts]
  );

  const featuredPosts = useMemo(
    () => indexedPosts.filter((item) => Boolean(item.post.is_featured)).slice(0, 3),
    [indexedPosts]
  );

  const allTags = useMemo(() => {
    const counts = new Map<string, number>();
    for (const item of indexedPosts) {
      for (const t of item.post.tags || []) {
        const clean = String(t).trim();
        if (clean) counts.set(clean, (counts.get(clean) || 0) + 1);
      }
    }
    return Array.from(counts.entries())
      .sort((a, b) => b[1] - a[1])
      .slice(0, 12);
  }, [indexedPosts]);

  const categoryEntries = useMemo(() => {
    const counts = new Map<string, number>();
    for (const item of indexedPosts) {
      if (item.category) counts.set(item.category, (counts.get(item.category) || 0) + 1);
    }
    return Array.from(counts.entries()).sort(([a], [b]) => a.localeCompare(b, 'id'));
  }, [indexedPosts]);

  const effectiveCategory = useMemo(() => {
    if (selectedCategory === 'ALL') return 'ALL';
    return categoryEntries.some(([cat]) => cat === selectedCategory) ? selectedCategory : 'ALL';
  }, [selectedCategory, categoryEntries]);

  const filteredPosts = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return indexedPosts.filter((item) => {
      if (effectiveCategory !== 'ALL' && item.category !== effectiveCategory) {
        return false;
      }
      if (
        selectedTag !== 'ALL' &&
        !(item.post.tags || []).some((t) => t.toLowerCase() === selectedTag.toLowerCase())
      ) {
        return false;
      }
      if (!q) return true;
      return item.searchBlob.includes(q);
    });
  }, [indexedPosts, effectiveCategory, selectedTag, searchQuery]);

  const displayedPosts = filteredPosts.slice(0, visibleCount);
  const hasMore = visibleCount < filteredPosts.length;
  const hasActiveFilter =
    effectiveCategory !== 'ALL' || selectedTag !== 'ALL' || searchQuery.trim().length > 0;

  if (posts.length === 0) {
    return (
      <EmptyState
        icon={<Newspaper className="w-6 h-6" />}
        title="Belum Ada Berita atau Publikasi"
        description="Berita, pengumuman, dan artikel pendidikan akan tampil di sini setelah dipublikasikan melalui Portal CMS."
      />
    );
  }

  const activeCoverUrl = activePost ? isSafeImageSrc(activePost.cover_image_url) : null;
  const activeCoverKey =
    activePost && activeCoverUrl ? `${activePost.id}::${activeCoverUrl}` : '';
  const activeSlug = activePost?.slug?.trim() || '';

  return (
    <div className="space-y-6">
      {/* Sorotan Berita Utama / Headline (Maks. 3 Terbaru) */}
      {featuredPosts.length > 0 && !hasActiveFilter && (
        <section aria-label="Berita Utama" className="space-y-3">
          <div className="flex items-center justify-between">
            <h2 className="text-sm font-extrabold uppercase tracking-wider text-emerald-800 flex items-center gap-2">
              <span className="inline-block w-2 h-2 rounded-full bg-emerald-600" />
              Berita Utama
            </h2>
          </div>
          <div
            className={`grid gap-4 ${
              featuredPosts.length === 1
                ? 'grid-cols-1'
                : featuredPosts.length === 2
                ? 'grid-cols-1 md:grid-cols-2'
                : 'grid-cols-1 md:grid-cols-3'
            }`}
          >
            {featuredPosts.map(({ post, plainTitle, excerptText }) => {
              const cover = isSafeImageSrc(post.cover_image_url);
              const slug = post.slug?.trim();
              return (
                <Link
                  key={post.id}
                  href={slug ? `/berita/${encodeURIComponent(slug)}` : '#'}
                  className="group glass-card rounded-3xl overflow-hidden border border-emerald-200/80 hover:border-emerald-400 transition flex flex-col"
                >
                  {cover && (
                    <div className="h-44 w-full overflow-hidden bg-slate-100">
                      {/* eslint-disable-next-line @next/next/no-img-element */}
                      <img
                        src={cover}
                        alt={plainTitle}
                        className="w-full h-full object-cover group-hover:scale-105 transition duration-300"
                      />
                    </div>
                  )}
                  <div className="p-4 sm:p-5 flex-1 flex flex-col justify-between gap-2.5">
                    <div className="space-y-1.5">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="px-2 py-0.5 rounded-full bg-emerald-600 text-white text-[10px] font-bold uppercase">
                          Headline
                        </span>
                        <span className="px-2 py-0.5 rounded-full bg-emerald-50 text-emerald-700 text-[10px] font-bold uppercase">
                          {(post.category || 'BERITA').replaceAll('_', ' ')}
                        </span>
                      </div>
                      <h3 className="font-extrabold text-slate-900 text-sm sm:text-base leading-snug group-hover:text-emerald-700 transition line-clamp-2">
                        {plainTitle}
                      </h3>
                      {excerptText && (
                        <p className="text-xs text-slate-600 line-clamp-2 leading-relaxed">
                          {excerptText}
                        </p>
                      )}
                    </div>
                    <span className="inline-flex items-center gap-1 text-xs font-bold text-emerald-700">
                      Baca Selengkapnya <ArrowRight className="w-3.5 h-3.5" />
                    </span>
                  </div>
                </Link>
              );
            })}
          </div>
        </section>
      )}

      {/* Filter & Pencarian */}
      <div className="glass-card rounded-2xl p-4 sm:p-5 space-y-3.5">
        {allTags.length > 0 && (
          <div className="flex flex-wrap items-center gap-1.5">
            <button
              type="button"
              onClick={() => {
                setSelectedTag('ALL');
                setVisibleCount(PAGE_SIZE);
              }}
              className={`px-2.5 py-1 rounded-full text-[11px] font-semibold border transition ${
                selectedTag === 'ALL'
                  ? 'bg-emerald-700 text-white border-emerald-700'
                  : 'bg-white text-slate-600 border-slate-200 hover:border-emerald-300'
              }`}
            >
              Semua Tag
            </button>
            {allTags.map(([tag, count]) => (
              <button
                key={tag}
                type="button"
                onClick={() => {
                  setSelectedTag(selectedTag === tag ? 'ALL' : tag);
                  setVisibleCount(PAGE_SIZE);
                }}
                className={`px-2.5 py-1 rounded-full text-[11px] font-semibold border transition ${
                  selectedTag === tag
                    ? 'bg-emerald-700 text-white border-emerald-700'
                    : 'bg-white text-slate-600 border-slate-200 hover:border-emerald-300'
                }`}
              >
                #{tag} ({count})
              </button>
            ))}
          </div>
        )}
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
          <div className="relative flex-1 min-w-0">
            <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="search"
              value={searchQuery}
              onChange={(e) => {
                setSearchQuery(e.target.value);
                setVisibleCount(PAGE_SIZE);
              }}
              placeholder="Cari judul, topik, atau penulis berita..."
              aria-label="Cari berita atau publikasi"
              className="w-full min-h-[44px] rounded-xl border border-slate-300/90 bg-white pl-10 pr-10 py-2 text-sm text-slate-900 placeholder:text-slate-400 transition focus:outline-none focus:ring-2 focus:ring-emerald-500/30 focus:border-emerald-600"
            />
            {searchQuery && (
              <button
                type="button"
                onClick={() => {
                  setSearchQuery('');
                  setVisibleCount(PAGE_SIZE);
                }}
                aria-label="Hapus kata kunci pencarian"
                className="absolute right-1 top-1/2 -translate-y-1/2 min-w-[36px] min-h-[36px] flex items-center justify-center rounded-lg text-slate-500 hover:text-slate-800 hover:bg-slate-100 transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500"
              >
                <X className="w-4 h-4" />
              </button>
            )}
          </div>
          <span className="text-xs font-medium text-slate-500 shrink-0 tabular-nums">
            Menampilkan {displayedPosts.length.toLocaleString('id-ID')} dari{' '}
            {filteredPosts.length.toLocaleString('id-ID')} publikasi
          </span>
        </div>

        {categoryEntries.length > 0 && (
          <div
            role="tablist"
            aria-label="Filter kategori publikasi"
            className="flex flex-wrap items-center gap-2"
          >
            <button
              type="button"
              role="tab"
              aria-selected={effectiveCategory === 'ALL'}
              onClick={() => {
                setSelectedCategory('ALL');
                setVisibleCount(PAGE_SIZE);
              }}
              className={`min-h-[40px] px-3.5 py-1.5 rounded-full text-xs font-semibold border transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500 ${
                effectiveCategory === 'ALL'
                  ? 'bg-emerald-700 text-white border-emerald-700 shadow-xs'
                  : 'bg-white text-slate-600 border-slate-200 hover:border-emerald-300 hover:text-emerald-700'
              }`}
            >
              Semua ({posts.length})
            </button>
            {categoryEntries.map(([cat, count]) => (
              <button
                key={cat}
                type="button"
                role="tab"
                aria-selected={effectiveCategory === cat}
                onClick={() => {
                  setSelectedCategory(cat);
                  setVisibleCount(PAGE_SIZE);
                }}
                className={`min-h-[40px] px-3.5 py-1.5 rounded-full text-xs font-semibold border uppercase tracking-wide transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500 ${
                  effectiveCategory === cat
                    ? 'bg-emerald-700 text-white border-emerald-700 shadow-xs'
                    : 'bg-white text-slate-600 border-slate-200 hover:border-emerald-300 hover:text-emerald-700'
                }`}
              >
                {formatCategoryLabel(cat)} ({count})
              </button>
            ))}
          </div>
        )}
      </div>

      {/* Daftar Publikasi */}
      {filteredPosts.length === 0 ? (
        <NoSearchResultState
          query={searchQuery}
          title="Publikasi Tidak Ditemukan"
          description="Tidak ada berita atau pengumuman yang cocok dengan kata kunci maupun kategori yang Anda pilih."
          onReset={
            hasActiveFilter
              ? () => {
                  setSelectedCategory('ALL');
                  setSearchQuery('');
                  setVisibleCount(PAGE_SIZE);
                }
              : undefined
          }
          resetLabel="Reset Pencarian & Kategori"
        />
      ) : (
        <>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-5 sm:gap-6">
            {displayedPosts.map(({ post, plainTitle, excerptText }) => {
              const safeCoverUrl = isSafeImageSrc(post.cover_image_url);
              const coverKey = safeCoverUrl ? `${post.id}::${safeCoverUrl}` : '';
              const showCover = Boolean(safeCoverUrl) && !brokenImages[coverKey];
              const dateLabel = formatPublishedDate(post.published_at);

              return (
                <article
                  key={post.id}
                  className="modular-card rounded-3xl overflow-hidden flex flex-col justify-between min-w-0 group"
                >
                  <div className="flex-1 flex flex-col min-w-0">
                    {showCover && safeCoverUrl && (
                      <div className="relative aspect-video w-full bg-slate-100 overflow-hidden border-b border-slate-100">
                        {/* eslint-disable-next-line @next/next/no-img-element */}
                        <img
                          src={safeCoverUrl}
                          alt={plainTitle || 'Sampul Publikasi'}
                          loading="lazy"
                          decoding="async"
                          onError={() =>
                            setBrokenImages((prev) => ({ ...prev, [coverKey]: true }))
                          }
                          className="w-full h-full object-cover transition-transform duration-300 group-hover:scale-[1.03]"
                        />
                      </div>
                    )}

                    <div className="p-5 sm:p-6 space-y-3 flex-1 min-w-0">
                      <span
                        className={`inline-block text-[11px] font-semibold uppercase tracking-wide px-3 py-1 rounded-full border ${getCategoryBadgeClass(
                          post.category
                        )}`}
                      >
                        {formatCategoryLabel(post.category)}
                      </span>
                      <h2
                        className="font-bold text-slate-900 text-base leading-snug [overflow-wrap:anywhere] group-hover:text-emerald-700 transition-colors rich-text-inline"
                        dangerouslySetInnerHTML={{
                          __html: prepareRichTextHtmlForRender(post.title, 'inline-single'),
                        }}
                      />
                      <p className="text-sm text-slate-600 leading-relaxed [overflow-wrap:anywhere] line-clamp-3">
                        {excerptText}
                      </p>
                    </div>
                  </div>

                  <div className="px-5 sm:px-6 pb-5 pt-3.5 border-t border-slate-100 space-y-3 min-w-0">
                    <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-500 min-w-0">
                      <span className="inline-flex items-center gap-1.5 min-w-0 truncate">
                        <User className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                        <span className="truncate">
                          {post.author_display_name || 'Tim Redaksi'}
                        </span>
                      </span>
                      {dateLabel && (
                        <time
                          dateTime={post.published_at || undefined}
                          className="inline-flex items-center gap-1 shrink-0"
                        >
                          <Calendar className="w-3.5 h-3.5 text-slate-400" />
                          <span>{dateLabel}</span>
                        </time>
                      )}
                    </div>

                    <button
                      type="button"
                      onClick={() => openPostModal(post)}
                      className="w-full min-h-[42px] inline-flex items-center justify-center gap-1.5 rounded-xl bg-emerald-50/85 hover:bg-emerald-100 text-emerald-800 border border-emerald-200/60 text-xs font-semibold px-3 py-2 transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500"
                    >
                      <span>Baca Selengkapnya</span>
                      <ArrowRight className="w-3.5 h-3.5 shrink-0" />
                    </button>
                  </div>
                </article>
              );
            })}
          </div>

          {hasMore && (
            <div className="flex justify-center pt-2">
              <button
                type="button"
                onClick={() => setVisibleCount((prev) => prev + PAGE_SIZE)}
                className="min-h-[44px] px-6 py-2.5 rounded-2xl bg-white border border-slate-200 hover:border-emerald-300 hover:bg-emerald-50/50 text-sm font-semibold text-slate-700 hover:text-emerald-800 shadow-xs transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500"
              >
                Muat Lebih Banyak ({(filteredPosts.length - displayedPosts.length).toLocaleString('id-ID')}{' '}
                tersisa)
              </button>
            </div>
          )}
        </>
      )}

      {/* Modal Baca Artikel Lengkap */}
      {activePost && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="berita-modal-title"
          onPointerDown={(e) => {
            backdropPointerDownRef.current = e.target === e.currentTarget;
          }}
          onClick={(e) => {
            if (e.target === e.currentTarget && backdropPointerDownRef.current) {
              closePostModal();
            }
            backdropPointerDownRef.current = false;
          }}
          className="fixed inset-0 z-[60] flex items-center justify-center bg-slate-900/55 backdrop-blur-xs p-3 sm:p-5 overflow-y-auto overscroll-contain"
        >
          <div
            ref={modalRef}
            className="w-full max-w-2xl max-h-[90dvh] flex flex-col rounded-3xl bg-white shadow-2xl border border-slate-200 overflow-hidden my-auto"
          >
            {/* Header Modal Sticky */}
            <div className="flex items-center justify-between gap-3 px-5 sm:px-7 py-3.5 border-b border-slate-100 bg-white/95 backdrop-blur shrink-0">
              <span
                className={`inline-block text-[11px] font-semibold uppercase tracking-wide px-3 py-1 rounded-full border ${getCategoryBadgeClass(
                  activePost.category
                )}`}
              >
                {formatCategoryLabel(activePost.category)}
              </span>
              <button
                type="button"
                onClick={closePostModal}
                aria-label="Tutup artikel"
                className="min-w-[40px] min-h-[40px] inline-flex items-center justify-center rounded-xl text-slate-500 hover:bg-slate-100 hover:text-slate-800 transition shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {/* Body Modal Scrollable */}
            <div className="overflow-y-auto overscroll-contain flex-1">
              {activeCoverUrl && !brokenImages[activeCoverKey] && (
                <div className="relative aspect-video w-full bg-slate-100 overflow-hidden border-b border-slate-100">
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img
                    src={activeCoverUrl}
                    alt={stripHtmlToPlainText(activePost.title) || 'Sampul Publikasi'}
                    decoding="async"
                    onError={() =>
                      setBrokenImages((prev) => ({ ...prev, [activeCoverKey]: true }))
                    }
                    className="w-full h-full object-cover"
                  />
                </div>
              )}

              <div className="p-5 sm:p-7 space-y-4">
                <h2
                  id="berita-modal-title"
                  className="text-xl sm:text-2xl font-extrabold text-slate-900 leading-snug [overflow-wrap:anywhere] rich-text-inline"
                  dangerouslySetInnerHTML={{
                    __html: prepareRichTextHtmlForRender(activePost.title, 'inline-single'),
                  }}
                />

                <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5 text-xs text-slate-500 pb-3 border-b border-slate-100">
                  <span className="inline-flex items-center gap-1.5">
                    <User className="w-3.5 h-3.5 text-emerald-700 shrink-0" />
                    <span>{activePost.author_display_name || 'Tim Redaksi'}</span>
                  </span>
                  {formatPublishedDate(activePost.published_at) && (
                    <time
                      dateTime={activePost.published_at || undefined}
                      className="inline-flex items-center gap-1.5"
                    >
                      <Calendar className="w-3.5 h-3.5 text-emerald-700 shrink-0" />
                      <span>{formatPublishedDate(activePost.published_at)}</span>
                    </time>
                  )}
                </div>

                {stripHtmlToPlainText(activePost.excerpt) && stripHtmlToPlainText(activePost.content) && (
                  <div
                    className="text-sm font-medium text-slate-700 bg-slate-50 border-l-4 border-emerald-500 px-4 py-3 rounded-r-xl leading-relaxed [overflow-wrap:anywhere] rich-text-inline"
                    dangerouslySetInnerHTML={{
                      __html: prepareRichTextHtmlForRender(activePost.excerpt, 'inline'),
                    }}
                  />
                )}

                {stripHtmlToPlainText(activePost.content) || stripHtmlToPlainText(activePost.excerpt) ? (
                  <div
                    className="text-sm text-slate-700 leading-relaxed rich-text-content"
                    dangerouslySetInnerHTML={{
                      __html: prepareRichTextHtmlForRender(
                        stripHtmlToPlainText(activePost.content)
                          ? activePost.content
                          : activePost.excerpt,
                        'block'
                      ),
                    }}
                  />
                ) : (
                  <p className="text-sm text-slate-500 italic">Konten artikel tidak tersedia.</p>
                )}
              </div>
            </div>

            {/* Footer Modal Sticky */}
            <div className="px-5 sm:px-7 py-3.5 border-t border-slate-100 bg-slate-50/80 flex flex-col-reverse sm:flex-row sm:items-center sm:justify-between gap-2.5 shrink-0">
              {activeSlug ? (
                <Link
                  href={`/berita/${encodeURIComponent(activeSlug)}`}
                  onClick={closePostModal}
                  className="w-full sm:w-auto min-h-[42px] inline-flex items-center justify-center gap-1.5 px-4 py-2 rounded-xl border border-slate-200 bg-white hover:border-emerald-300 hover:text-emerald-800 text-slate-700 text-xs sm:text-sm font-semibold transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500"
                >
                  <span>Buka Halaman Penuh</span>
                  <ExternalLink className="w-3.5 h-3.5 shrink-0" />
                </Link>
              ) : (
                <span />
              )}
              <button
                type="button"
                onClick={closePostModal}
                className="w-full sm:w-auto min-h-[42px] px-5 py-2 rounded-xl bg-slate-900 hover:bg-emerald-700 text-white text-xs sm:text-sm font-semibold transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500"
              >
                Tutup Artikel
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
