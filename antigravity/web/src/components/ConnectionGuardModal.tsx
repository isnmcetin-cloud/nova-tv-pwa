import React from 'react';
import { ExternalLink, RefreshCw, ShieldAlert, X } from 'lucide-react';
import type { PlayableMedia, PlaybackGuardDecision } from '../types/iptv';
import { buildShortcutSafePlayUrl } from '../services/shortcutBridge';

interface ConnectionGuardModalProps {
  decision: PlaybackGuardDecision;
  media: PlayableMedia;
  checking: boolean;
  onRecheck: () => void;
  onClose: () => void;
}

export const ConnectionGuardModal: React.FC<ConnectionGuardModalProps> = ({
  decision,
  media,
  checking,
  onRecheck,
  onClose
}) => {
  const connBadge =
    decision.activeConnections !== null && decision.maxConnections !== null
      ? `Aktif Bağlantı: ${decision.activeConnections} / ${decision.maxConnections}`
      : 'Aktif Bağlantı: Doğrulanamadı (Bilinmiyor)';

  // If browser failed to verify because of HTTPS->HTTP Mixed Content, allow handing off to the on-device Apple Shortcut (which still checks active_cons < max_connections fail-closed natively!)
  const shortcutVlcUrl =
    decision.reason === 'unknown_connection_state' ? buildShortcutSafePlayUrl(media, 'vlc') : null;
  const shortcutOutplayerUrl =
    decision.reason === 'unknown_connection_state'
      ? buildShortcutSafePlayUrl(media, 'outplayer')
      : null;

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
          <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
            <div
              style={{
                width: 42,
                height: 42,
                borderRadius: 12,
                display: 'grid',
                placeItems: 'center',
                background: 'rgba(251, 113, 133, 0.16)',
                border: '1px solid rgba(251, 113, 133, 0.35)',
                flexShrink: 0
              }}
            >
              <ShieldAlert size={22} color="var(--danger)" />
            </div>
            <div>
              <span className="badge danger">Yayın Güvenlik Kilidi</span>
              <h3 style={{ margin: '6px 0 0', fontSize: '1.08rem' }}>{decision.title}</h3>
            </div>
          </div>
          <button type="button" className="icon-btn" onClick={onClose} aria-label="Kapat">
            <X size={18} />
          </button>
        </div>

        <div
          className="panel"
          style={{
            marginBottom: 14,
            background: 'rgba(251, 113, 133, 0.07)',
            borderColor: 'rgba(251, 113, 133, 0.25)'
          }}
        >
          <div style={{ fontSize: '0.84rem', color: 'var(--text-secondary)', marginBottom: 6 }}>
            İstenen Yayın: <strong style={{ color: 'var(--text-primary)' }}>{media.title}</strong>
          </div>
          <div style={{ fontSize: '0.9rem', lineHeight: 1.5, color: 'var(--text-primary)' }}>
            {decision.message}
          </div>
          <div style={{ marginTop: 10, display: 'flex', gap: 8, flexWrap: 'wrap' }}>
            <span className="badge">{connBadge}</span>
            <span className="badge">Fail-Closed Koruma Aktif</span>
          </div>
        </div>

        <p style={{ margin: '0 0 14px', fontSize: '0.8rem', color: 'var(--text-muted)', lineHeight: 1.45 }}>
          Televizyondaki (ör. MK IPTV) açık yayını kapattıktan veya ağ bağlantınızı kontrol ettikten sonra
          yeniden doğrulama yapabilirsiniz. Doğrulama geçmeden sunucuya hiçbir medya akış isteği gönderilmez.
        </p>

        {(shortcutVlcUrl || shortcutOutplayerUrl) && (
          <div className="panel" style={{ marginBottom: 14, fontSize: '0.81rem' }}>
            <strong style={{ display: 'block', marginBottom: 8, color: 'var(--accent)' }}>
              HTTP Sağlayıcı için iPhone Kısayol Köprüsü (Cihaz İçi Bağlantı Kontrollü):
            </strong>
            <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
              {shortcutVlcUrl && (
                <a href={shortcutVlcUrl} className="btn-ghost" style={{ textDecoration: 'none' }}>
                  <ExternalLink size={14} /> <span>Kısayol + VLC ile Dene</span>
                </a>
              )}
              {shortcutOutplayerUrl && (
                <a href={shortcutOutplayerUrl} className="btn-ghost" style={{ textDecoration: 'none' }}>
                  <ExternalLink size={14} /> <span>Kısayol + Outplayer ile Dene</span>
                </a>
              )}
            </div>
          </div>
        )}

        <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap' }}>
          <button
            type="button"
            className="btn-primary"
            disabled={checking}
            onClick={onRecheck}
          >
            <RefreshCw size={16} />
            <span>{checking ? 'Kontrol Ediliyor...' : 'Bağlantı Durumunu Yeniden Kontrol Et'}</span>
          </button>
          <button type="button" className="btn-ghost" onClick={onClose}>
            Vazgeç
          </button>
        </div>
      </div>
    </div>
  );
};
