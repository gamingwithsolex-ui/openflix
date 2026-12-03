import React from 'react';

export function HeroSkeleton() {
  return (
    <section className="relative w-full h-[76vh] min-h-[500px] max-h-[860px] bg-[#080808] overflow-hidden">
      <div className="absolute inset-0 skeleton-shimmer opacity-60" />
      <div className="absolute inset-0 bg-gradient-to-r from-[#080808] via-[#080808]/75 to-transparent" />
      <div className="absolute inset-0 bg-gradient-to-t from-[#141414] via-transparent to-black/50" />
      <div className="relative z-10 max-w-[1440px] mx-auto h-full flex flex-col justify-end px-4 sm:px-8 lg:px-14 pb-16 sm:pb-24">
        <div className="w-28 h-5 rounded-full skeleton-shimmer mb-4" />
        <div className="w-72 sm:w-[440px] h-11 sm:h-14 rounded-lg skeleton-shimmer mb-4" />
        <div className="flex gap-3 mb-4">
          <div className="w-16 h-5 rounded skeleton-shimmer" />
          <div className="w-20 h-5 rounded skeleton-shimmer" />
          <div className="w-24 h-5 rounded skeleton-shimmer" />
        </div>
        <div className="w-full max-w-xl h-16 rounded-lg skeleton-shimmer mb-6" />
        <div className="flex gap-3">
          <div className="w-36 h-11 rounded-md skeleton-shimmer" />
          <div className="w-36 h-11 rounded-md skeleton-shimmer" />
        </div>
      </div>
    </section>
  );
}

export function RowSkeleton({ count = 7, variant = 'poster' }) {
  const aspectClass = variant === 'top10' ? 'w-[155px] sm:w-[190px] h-[220px] sm:h-[260px]' : 'w-[148px] sm:w-[180px] lg:w-[196px] aspect-[2/3]';
  return (
    <div className="px-4 sm:px-8 lg:px-14 py-4">
      <div className="w-48 h-6 rounded skeleton-shimmer mb-4" />
      <div className="flex gap-3 sm:gap-4 overflow-hidden">
        {Array.from({ length: count }).map((_, idx) => (
          <div key={idx} className={`shrink-0 rounded-lg skeleton-shimmer ${aspectClass}`} />
        ))}
      </div>
    </div>
  );
}

export function GridSkeleton({ count = 12 }) {
  return (
    <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 xl:grid-cols-6 gap-4 sm:gap-5">
      {Array.from({ length: count }).map((_, idx) => (
        <div key={idx} className="aspect-[2/3] rounded-lg skeleton-shimmer" />
      ))}
    </div>
  );
}

export function ModalSkeleton() {
  return (
    <div className="p-6 sm:p-8 space-y-6">
      <div className="w-full h-56 sm:h-80 rounded-xl skeleton-shimmer" />
      <div className="w-2/3 h-8 rounded skeleton-shimmer" />
      <div className="w-full h-20 rounded skeleton-shimmer" />
      <div className="grid grid-cols-3 sm:grid-cols-6 gap-3">
        {Array.from({ length: 6 }).map((_, idx) => (
          <div key={idx} className="h-28 rounded-lg skeleton-shimmer" />
        ))}
      </div>
    </div>
  );
}
