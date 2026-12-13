import React from 'react';

interface UserAvatarProps {
  name: string;
  src?: string | null;
  sizeClass?: string;
  borderClass?: string;
  textClass?: string;
}

function getInitials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return 'SG';
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return `${parts[0][0] ?? ''}${parts[1][0] ?? ''}`.toUpperCase();
}

export function UserAvatar({
  name,
  src,
  sizeClass = 'w-10 h-10',
  borderClass = 'border border-[#10A878]/40',
  textClass = 'text-xs',
}: UserAvatarProps) {
  const cleanSrc = typeof src === 'string' ? src.trim() : '';
  if (cleanSrc) {
    return (
      <img
        src={cleanSrc}
        alt={name}
        referrerPolicy="no-referrer"
        className={`${sizeClass} rounded-full object-cover ${borderClass} shrink-0`}
      />
    );
  }

  return (
    <div
      aria-label={name}
      className={`${sizeClass} rounded-full bg-[#10213D] text-[#10A878] font-bold ${textClass} ${borderClass} flex items-center justify-center shrink-0 select-none`}
    >
      {getInitials(name)}
    </div>
  );
}
