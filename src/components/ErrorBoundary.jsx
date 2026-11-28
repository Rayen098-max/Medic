import React from 'react';
import { AlertTriangle, RefreshCw, MessageCircle } from 'lucide-react';

export class ErrorBoundary extends React.Component {
  constructor(props) {
    super(props);
    this.state = { hasError: false, error: null };
  }

  static getDerivedStateFromError(error) {
    return { hasError: true, error };
  }

  componentDidCatch(error, errorInfo) {
    console.error("ErrorBoundary caught an unhandled component error:", error, errorInfo);
  }

  handleReload = () => {
    window.location.reload();
  };

  render() {
    if (this.state.hasError) {
      const fallbackPhone = this.props.supportPhone || '919876543210';
      const whatsappUrl = `https://wa.me/${fallbackPhone}?text=${encodeURIComponent("Hi, I encountered an issue viewing my 3D posture recovery plan on Medic. Could you please assist?")}`;

      return (
        <div style={{
          minHeight: '100dvh',
          width: '100vw',
          backgroundColor: '#070b14',
          color: '#f8fafc',
          display: 'flex',
          flexDirection: 'column',
          alignItems: 'center',
          justifyContent: 'center',
          padding: '24px',
          fontFamily: "'Montserrat', system-ui, -apple-system, sans-serif",
          position: 'relative',
          overflow: 'hidden'
        }}>
          {/* Subtle Ambient Glow */}
          <div style={{
            position: 'absolute',
            width: '320px',
            height: '320px',
            background: 'radial-gradient(circle, rgba(0, 210, 255, 0.15) 0%, rgba(7, 11, 20, 0) 70%)',
            top: '20%',
            left: '50%',
            transform: 'translateX(-50%)',
            pointerEvents: 'none'
          }} />

          {/* Branded Card */}
          <div style={{
            maxWidth: '460px',
            width: '100%',
            background: 'rgba(15, 23, 42, 0.85)',
            border: '1px solid rgba(0, 210, 255, 0.3)',
            borderRadius: '20px',
            padding: '32px 24px',
            boxShadow: '0 20px 40px rgba(0,0,0,0.6), 0 0 30px rgba(0, 210, 255, 0.15)',
            backdropFilter: 'blur(12px)',
            WebkitBackdropFilter: 'blur(12px)',
            textAlign: 'center',
            position: 'relative',
            zIndex: 1
          }}>
            <div style={{
              width: '56px',
              height: '56px',
              borderRadius: '50%',
              backgroundColor: 'rgba(0, 210, 255, 0.1)',
              border: '1px solid rgba(0, 210, 255, 0.3)',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              margin: '0 auto 20px',
              color: '#00d2ff'
            }}>
              <AlertTriangle size={28} />
            </div>

            <h2 style={{
              fontSize: '1.25rem',
              fontWeight: 800,
              letterSpacing: '0.5px',
              marginBottom: '10px',
              color: '#ffffff'
            }}>
              Recovery Portal Paused
            </h2>

            <p style={{
              fontSize: '0.9rem',
              color: '#94a3b8',
              lineHeight: 1.6,
              marginBottom: '24px'
            }}>
              We encountered a temporary display issue loading the 3D anatomical viewer. Your clinical prescription and exercises remain completely safe.
            </p>

            <div style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
              <button
                onClick={this.handleReload}
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  gap: '8px',
                  width: '100%',
                  padding: '12px 20px',
                  borderRadius: '12px',
                  backgroundColor: '#00d2ff',
                  color: '#070b14',
                  fontWeight: 800,
                  fontSize: '0.9rem',
                  border: 'none',
                  cursor: 'pointer',
                  boxShadow: '0 0 20px rgba(0, 210, 255, 0.4)',
                  transition: 'transform 0.2s'
                }}
              >
                <RefreshCw size={16} /> Reload Portal
              </button>

              <a
                href={whatsappUrl}
                target="_blank"
                rel="noopener noreferrer"
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  gap: '8px',
                  width: '100%',
                  padding: '12px 20px',
                  borderRadius: '12px',
                  backgroundColor: 'rgba(37, 211, 102, 0.12)',
                  color: '#25D366',
                  fontWeight: 700,
                  fontSize: '0.9rem',
                  border: '1px solid rgba(37, 211, 102, 0.35)',
                  textDecoration: 'none',
                  boxSizing: 'border-box'
                }}
              >
                <MessageCircle size={16} /> Contact Physio on WhatsApp
              </a>
            </div>

            {/* Collapsed Technical Error Details */}
            {this.state.error && (
              <details style={{ marginTop: '20px', textAlign: 'left' }}>
                <summary style={{
                  fontSize: '0.72rem',
                  color: '#64748b',
                  cursor: 'pointer',
                  outline: 'none',
                  userSelect: 'none'
                }}>
                  Technical Details
                </summary>
                <pre style={{
                  marginTop: '8px',
                  padding: '10px',
                  backgroundColor: 'rgba(0,0,0,0.4)',
                  borderRadius: '8px',
                  fontSize: '0.7rem',
                  color: '#ef4444',
                  whiteSpace: 'pre-wrap',
                  wordBreak: 'break-all'
                }}>
                  {String(this.state.error?.message || this.state.error)}
                </pre>
              </details>
            )}
          </div>
        </div>
      );
    }

    return this.props.children;
  }
}
