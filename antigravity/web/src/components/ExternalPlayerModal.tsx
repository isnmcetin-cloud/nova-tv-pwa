import React from 'react';
import { ExternalLink, Play, ShieldCheck, X } from 'lucide-react';
import type { PlayableMedia } from '../types/iptv';
import {
  buildDirectExternalPlayerUrl,
  buildShortcutSafePlayUrl,
  isShortcutManagedStream,
  SHORTCUT_NAMES,
  type ExternalPlayerId
} from '../services/shortcutBridge';

interface ExternalPlayerModalProps {
  media: PlayableMedia;
  onClose: () => void;
}

const PLAYERS: Array<{ id: ExternalPlayerId; label: string; desc: string }> = [
  {
    id: 'vlc',
    label: 'VLC ile Güvenli İzle',
    desc: 'Ücretsiz & reklamsız • HTTP HLS, MKV, 4K HEVC, çoklu ses & altyazı, AirPlay'
  },
  {
    id: 'outplayer',
    label: 'Outplayer ile Güvenli İzle',
    desc: 'Ücretsiz & reklamsız • iOS 932pt tam ekran, PiP (Resim İçinde Resim), hızlı geçiş'
  },
  {
    id: 'infuse',
    label: 'Infuse ile Güvenli İzle',
    desc: 'Harici iOS medya oynatıcı bağlantısı'
  }
];

export const ExternalPlayerModal: React.FC<ExternalPlayerModalProps> = ({ media, onClose }) => {
  const isShortcutStream = isShortcutManagedStream(media.streamUrl);

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal-sheet" onClick={(e) => e.stopPropagation()}>
        <div
          style={{
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'flex-start',
            gap: 12,
            marginBottom: 14
          }}
        >
          <div>
            <span className="badge accent">iPhone Hibrit Oynatıcı Köprüsü</span>
            <h3 style={{ margin: '6px 0 2px', fontSize: '1.1rem' }}>{media.title}</h3>
            {media.subtitle && (
              <div style={{ fontSize: '0.82rem', color: 'var(--text-secondary)' }}>
                {media.subtitle}
              </div>
            )}
          </div>
          <button type="button" className="icon-btn" onClick={onClose} aria-label="Kapat">
            <X size={18} />
          </button>
        </div>

        <div className="panel" style={{ marginBottom: 14, fontSize: '0.84rem', lineHeight: 1.5 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 6, color: 'var(--accent)', fontWeight: 700 }}>
            <ShieldCheck size={17} />
            <span>Aktif Bağlantı Kontrollü HTTP Oynatma ({SHORTCUT_NAMES.safePlay})</span>
          </div>
          <span style={{ color: 'var(--text-secondary)' }}>
            Seçtiğiniz oynatıcıya dokunduğunuzda iPhone Kısayolu önce sağlayıcıdaki anlık{' '}
            <strong>aktif bağlantı sayısını (0/1)</strong> kontrol eder; TV açık veya durum
            bilinmiyorsa yayını engeller, uygunsa şifreyi tarayıcıya hiç sokmadan doğrudan oynatıcıda
            tam ekran açar.
          </span>
        </div>

        <div style={{ display: 'flex', flexDirection: 'column', gap: 10, marginBottom: 14 }}>
          {PLAYERS.map((pl) => {
            const shortcutHref = buildShortcutSafePlayUrl(media, pl.id);
            const directHref = !isShortcutStream
              ? buildDirectExternalPlayerUrl(media.streamUrl, pl.id, media.title)
              : null;
            const targetHref = shortcutHref || directHref;
            if (!targetHref) return null;

            return (
              <a
                key={pl.id}
                href={targetHref}
                className={pl.id === 'vlc' ? 'btn-primary' : 'btn-ghost'}
                style={{
                  display: 'flex',
                  justifyContent: 'space-between',
                  alignItems: 'center',
                  padding: '12px 14px',
                  textDecoration: 'none',
                  height: 'auto'
                }}
              >
                <div style={{ textAlign: 'left' }}>
                  <div style={{ fontWeight: 700, fontSize: '0.93rem', display: 'flex', alignItems: 'center', gap: 7 }}>
                    <Play size={15} />
                    <span>{pl.label}</span>
                  </div>
                  <div
                    style={{
                      fontSize: '0.76rem',
                      opacity: 0.84,
                      marginTop: 3,
                      fontWeight: 500
                    }}
                  >
                    {pl.desc}
                  </div>
                </div>
                <ExternalLink size={16} />
              </a>
            );
          })}
        </div>

        <button type="button" className="btn-ghost" style={{ width: '100%' }} onClick={onClose}>
          Kapat
        </button>
      </div>
    </div>
  );
};
