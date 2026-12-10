import React from 'react';

export default function AppRouteLoading() {
  return (
    <div className="space-y-5" aria-busy="true" aria-label="กำลังโหลดหน้าจอ">
      <div className="dp-glass rounded-2xl p-5 sm:p-6">
        <div className="dp-skeleton h-4 w-40 rounded-lg" />
        <div className="dp-skeleton mt-2.5 h-7 w-64 rounded-lg" />
        <div className="dp-skeleton mt-2 h-4 w-96 max-w-full rounded-lg" />
      </div>

      <div className="grid grid-cols-2 gap-3.5 sm:grid-cols-3 lg:grid-cols-5">
        {[0, 1, 2, 3, 4].map((idx) => (
          <div key={idx} className="dp-glass rounded-2xl p-4">
            <div className="dp-skeleton h-4 w-24 rounded-md" />
            <div className="dp-skeleton mt-4 h-8 w-16 rounded-lg" />
            <div className="dp-skeleton mt-2 h-3 w-20 rounded-md" />
          </div>
        ))}
      </div>

      <div className="dp-glass rounded-2xl p-5 space-y-3">
        {[0, 1, 2, 3, 4].map((row) => (
          <div key={row} className="dp-skeleton h-12 rounded-xl" />
        ))}
      </div>
    </div>
  );
}
