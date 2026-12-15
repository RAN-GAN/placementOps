import React from 'react';

export const SkeletonBar: React.FC<{ className?: string }> = ({ className = '' }) => (
  <div className={`animate-pulse rounded-control bg-card-hover ${className}`} />
);

export const PipelineSkeleton: React.FC = () => (
  <div className="flex-1 min-h-0 flex flex-col w-full">
    <div className="h-11 flex-none flex items-center gap-2 px-4 border-b border-hair">
      <SkeletonBar className="h-7 w-16" />
      <SkeletonBar className="h-7 w-20" />
      <SkeletonBar className="h-7 w-20" />
      <div className="flex-1" />
      <SkeletonBar className="h-7 w-44" />
    </div>
    <div className="flex-1 min-h-0 flex px-4 gap-3 pt-3 overflow-hidden">
      {[0, 1, 2, 3, 4, 5].map((col) => (
        <div key={col} className="flex-1 min-w-[180px] space-y-2.5">
          <div className="flex items-center gap-2 h-8">
            <SkeletonBar className="h-3 w-20" />
            <SkeletonBar className="h-3 w-5" />
          </div>
          {[0, 1, 2].slice(0, col % 2 === 0 ? 3 : 2).map((card) => (
            <div key={card} className="rounded-card border border-hair bg-card p-3 space-y-2">
              <SkeletonBar className="h-4 w-3/4" />
              <SkeletonBar className="h-3 w-1/2" />
              <SkeletonBar className="h-3 w-2/3" />
            </div>
          ))}
        </div>
      ))}
    </div>
  </div>
);

export const TableSkeleton: React.FC = () => (
  <div className="flex-1 min-h-0 flex flex-col w-full">
    <div className="h-11 flex-none flex items-center gap-2 px-4 border-b border-hair">
      <SkeletonBar className="h-7 w-32" />
      <SkeletonBar className="h-7 w-32" />
      <div className="flex-1" />
      <SkeletonBar className="h-7 w-24" />
    </div>
    <div className="p-4 space-y-2">
      {[0, 1, 2, 3, 4, 5, 6].map((row) => (
        <div key={row} className="flex items-center gap-4 h-12 border-b border-hair/60">
          <SkeletonBar className="h-3.5 w-10" />
          <SkeletonBar className="h-3.5 w-48" />
          <SkeletonBar className="h-3.5 w-24" />
          <SkeletonBar className="h-3.5 w-16 ml-auto" />
          <SkeletonBar className="h-3.5 w-20" />
          <SkeletonBar className="h-3.5 w-24" />
        </div>
      ))}
    </div>
  </div>
);
