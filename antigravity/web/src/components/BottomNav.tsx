import React from 'react';
import { Film, Home, Settings, Tv, Clapperboard } from 'lucide-react';
import type { TabId } from '../types/iptv';

interface BottomNavProps {
  activeTab: TabId;
  onChange: (tab: TabId) => void;
}

const ITEMS: Array<{ id: TabId; label: string; icon: React.ComponentType<{ size?: number }> }> = [
  { id: 'home', label: 'Ana Sayfa', icon: Home },
  { id: 'live', label: 'Canlı TV', icon: Tv },
  { id: 'movies', label: 'Filmler', icon: Film },
  { id: 'series', label: 'Diziler', icon: Clapperboard },
  { id: 'settings', label: 'Ayarlar', icon: Settings }
];

export const BottomNav: React.FC<BottomNavProps> = ({ activeTab, onChange }) => {
  return (
    <nav className="bottom-nav" aria-label="Ana gezinme">
      {ITEMS.map((item) => {
        const Icon = item.icon;
        const active = activeTab === item.id;
        return (
          <button
            key={item.id}
            type="button"
            className={`nav-item${active ? ' active' : ''}`}
            onClick={() => onChange(item.id)}
            aria-current={active ? 'page' : undefined}
          >
            <Icon size={21} />
            <span>{item.label}</span>
          </button>
        );
      })}
    </nav>
  );
};
