import React, { useState, useEffect, useCallback, useRef } from 'react';
import {
  useParams,
  useSearchParams,
  useLocation,
  useNavigate,
  Link,
} from 'react-router-dom';
import {
  CheckCircle2,
  XCircle,
  AlertTriangle,
  ShieldAlert,
  Lock,
  WifiOff,
  Loader2,
  Calendar,
  MapPin,
  Ticket,
  User,
  Clock,
  QrCode,
  ArrowRight,
  RefreshCw,
  LogOut,
  Users,
} from 'lucide-react';
import api from '../../lib/axios.js';
import { useAuth } from '../../context/AuthContext.jsx';
import TickzaLogo from '../../components/ui/TickzaLogo.jsx';
import { appendRedirectToPath } from '../../lib/redirectHelper.js';
import { resolveEventCoverImage, handleImageFallback } from '../../lib/imageHelper.js';

const STATUS_THEMES = {
  VALID: {
    bg: '#ECFDF5',
    border: '#10B981',
    iconBg: '#10B981',
    text: '#065F46',
    subtext: '#047857',
    badge: 'AUTHENTIC TICKET • READY FOR ENTRY',
    title: 'Ticket Verified',
  },
  SUCCESS: {
    bg: '#ECFDF5',
    border: '#059669',
    iconBg: '#059669',
    text: '#064E3B',
    subtext: '#047857',
    badge: 'CHECK-IN COMPLETED',
    title: 'Checked In Successfully',
  },
  ALREADY_CHECKED_IN: {
    bg: '#FFFBEB',
    border: '#F59E0B',
    iconBg: '#F59E0B',
    text: '#92400E',
    subtext: '#B45309',
    badge: 'DUPLICATE SCAN BLOCKED',
    title: 'Already Checked In',
  },
  CANCELLED: {
    bg: '#FEF2F2',
    border: '#EF4444',
    iconBg: '#EF4444',
    text: '#991B1B',
    subtext: '#B91C1C',
    badge: 'TICKET CANCELLED',
    title: 'Entry Denied — Cancelled',
  },
  REFUNDED: {
    bg: '#FEF2F2',
    border: '#EF4444',
    iconBg: '#EF4444',
    text: '#991B1B',
    subtext: '#B91C1C',
    badge: 'TICKET REFUNDED',
    title: 'Entry Denied — Refunded',
  },
  INVALID: {
    bg: '#FEF2F2',
    border: '#EF4444',
    iconBg: '#EF4444',
    text: '#991B1B',
    subtext: '#B91C1C',
    badge: 'INVALID VERIFICATION',
    title: 'Invalid Ticket or QR Link',
  },
  UNAUTHORIZED: {
    bg: '#FFF7ED',
    border: '#F97316',
    iconBg: '#F97316',
    text: '#9A3412',
    subtext: '#C2410C',
    badge: 'ACCESS RESTRICTED',
    title: 'Authorisation Required',
  },
  AUTH_REQUIRED: {
    bg: '#EFF6FF',
    border: '#2457FF',
    iconBg: '#2457FF',
    text: '#1E3A8A',
    subtext: '#1D4ED8',
    badge: 'STAFF SIGN-IN REQUIRED',
    title: 'Sign In to Verify Ticket',
  },
  NETWORK_ERROR: {
    bg: '#F8FAFC',
    border: '#64748B',
    iconBg: '#64748B',
    text: '#1E293B',
    subtext: '#475569',
    badge: 'CONNECTION ISSUE',
    title: 'Unable to Reach Verification Server',
  },
};

function formatDateTime(value) {
  if (!value) return '—';
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return String(value);
  return d.toLocaleString(undefined, {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  });
}

function formatEventDate(startDate, startTime) {
  if (!startDate) return startTime || 'Date TBA';
  const d = new Date(startDate);
  if (Number.isNaN(d.getTime())) return startTime || String(startDate);
  const dateStr = d.toLocaleDateString(undefined, {
    weekday: 'short',
    month: 'short',
    day: 'numeric',
    year: 'numeric',
  });
  return startTime ? `${dateStr} • ${startTime}` : dateStr;
}

export default function CheckInVerifyPage() {
  const { ticketId = '' } = useParams();
  const [searchParams] = useSearchParams();
  const location = useLocation();
  const navigate = useNavigate();
  const { user, loading: authLoading, logout, isOrganizer, isAdmin } = useAuth();

  const qrToken = (
    searchParams.get('t') ||
    searchParams.get('token') ||
    searchParams.get('qrToken') ||
    ''
  ).trim();

  const currentRelativeUrl = `${location.pathname}${location.search}${location.hash}`;

  // Status state machine:
  // LOADING | AUTH_REQUIRED | VALID | SUCCESS | ALREADY_CHECKED_IN | CANCELLED | REFUNDED | INVALID | UNAUTHORIZED | NETWORK_ERROR
  const [status, setStatus] = useState('LOADING');
  const [message, setMessage] = useState('');
  const [payload, setPayload] = useState(null);
  const [confirming, setConfirming] = useState(false);
  const confirmingRef = useRef(false);

  const verifyTicket = useCallback(async () => {
    if (authLoading) return;

    const storedToken = localStorage.getItem('tickapp_token');
    if (!user && !storedToken) {
      setStatus('AUTH_REQUIRED');
      setMessage('Sign in with an authorised organizer, admin, or event check-in staff account to inspect and admit this ticket.');
      setPayload(null);
      return;
    }

    if (!qrToken) {
      setStatus('INVALID');
      setMessage('Verification security token is missing from this link. Please scan the official ticket QR code again.');
      setPayload(null);
      return;
    }

    setStatus('LOADING');
    setMessage('');

    try {
      const { data } = await api.get(`/tickets/checkin/verify/${encodeURIComponent(ticketId)}`, {
        params: { t: qrToken },
      });

      const code = data.code || data.data?.verificationState;
      setPayload(data.data || null);
      setMessage(data.message || '');

      if (code === 'ALREADY_CHECKED_IN' || data.data?.verificationState === 'ALREADY_CHECKED_IN') {
        setStatus('ALREADY_CHECKED_IN');
      } else if (code === 'TICKET_CANCELLED' || data.data?.ticket?.status === 'CANCELLED') {
        setStatus('CANCELLED');
      } else if (code === 'TICKET_REFUNDED' || data.data?.ticket?.status === 'REFUNDED') {
        setStatus('REFUNDED');
      } else if (data.canCheckIn === false) {
        setStatus('INVALID');
      } else {
        setStatus('VALID');
      }
    } catch (err) {
      if (!err.response) {
        setStatus('NETWORK_ERROR');
        setMessage('Could not connect to Tickza servers. Check your internet connection and tap Retry.');
        return;
      }

      const httpStatus = err.response.status;
      const errData = err.response.data || {};
      const errCode = errData.code;

      if (httpStatus === 401) {
        setStatus('AUTH_REQUIRED');
        setMessage('Your session has expired. Please sign in again to continue verification.');
        setPayload(null);
        return;
      }

      if (httpStatus === 403 || errCode === 'NOT_AUTHORIZED_FOR_EVENT') {
        setStatus('UNAUTHORIZED');
        setPayload(errData.data || null);
        setMessage(errData.message || 'You are not authorised to check in tickets for this event.');
        return;
      }

      if (httpStatus === 409 || errCode === 'ALREADY_CHECKED_IN') {
        setStatus('ALREADY_CHECKED_IN');
        setPayload(errData.data || null);
        setMessage(errData.message || 'This ticket has already been checked in.');
        return;
      }

      if (errCode === 'TICKET_CANCELLED') {
        setStatus('CANCELLED');
        setPayload(errData.data || null);
        setMessage(errData.message || 'This ticket has been cancelled.');
        return;
      }

      if (errCode === 'TICKET_REFUNDED') {
        setStatus('REFUNDED');
        setPayload(errData.data || null);
        setMessage(errData.message || 'This ticket has been refunded.');
        return;
      }

      setStatus('INVALID');
      setPayload(errData.data || null);
      setMessage(errData.message || 'This ticket or QR code could not be verified.');
    }
  }, [authLoading, user, ticketId, qrToken]);

  useEffect(() => {
    verifyTicket();
  }, [verifyTicket]);

  const handleConfirmCheckIn = async () => {
    if (confirmingRef.current || status !== 'VALID') return;
    confirmingRef.current = true;
    setConfirming(true);

    try {
      const { data } = await api.post(`/tickets/checkin/verify/${encodeURIComponent(ticketId)}`, {
        t: qrToken,
      });

      setPayload(data.data || payload);
      setMessage(data.message || 'Attendee checked in successfully.');
      setStatus('SUCCESS');
    } catch (err) {
      if (!err.response) {
        setMessage('Network error while confirming check-in. Please check your connection and try again.');
        setStatus('NETWORK_ERROR');
      } else {
        const errData = err.response.data || {};
        const errCode = errData.code;

        if (err.response.status === 409 || errCode === 'ALREADY_CHECKED_IN') {
          setPayload(errData.data || payload);
          setMessage(errData.message || 'This ticket was already checked in.');
          setStatus('ALREADY_CHECKED_IN');
        } else if (err.response.status === 403 || errCode === 'NOT_AUTHORIZED_FOR_EVENT') {
          setPayload(errData.data || null);
          setMessage(errData.message || 'You are not authorised to check in tickets for this event.');
          setStatus('UNAUTHORIZED');
        } else if (errCode === 'TICKET_CANCELLED') {
          setPayload(errData.data || payload);
          setMessage(errData.message || 'This ticket has been cancelled.');
          setStatus('CANCELLED');
        } else if (errCode === 'TICKET_REFUNDED') {
          setPayload(errData.data || payload);
          setMessage(errData.message || 'This ticket has been refunded.');
          setStatus('REFUNDED');
        } else {
          setPayload(errData.data || null);
          setMessage(errData.message || 'Check-in confirmation failed.');
          setStatus('INVALID');
        }
      }
    } finally {
      confirmingRef.current = false;
      setConfirming(false);
    }
  };

  const handleSwitchAccount = () => {
    logout();
    navigate(appendRedirectToPath('/login', currentRelativeUrl), { replace: true });
  };

  const renderStatusIcon = () => {
    switch (status) {
      case 'VALID':
      case 'SUCCESS':
        return <CheckCircle2 size={34} />;
      case 'ALREADY_CHECKED_IN':
        return <AlertTriangle size={32} />;
      case 'UNAUTHORIZED':
        return <ShieldAlert size={32} />;
      case 'AUTH_REQUIRED':
        return <Lock size={30} />;
      case 'NETWORK_ERROR':
        return <WifiOff size={30} />;
      default:
        return <XCircle size={34} />;
    }
  };

  const theme = STATUS_THEMES[status] || STATUS_THEMES.INVALID;
  const ticket = payload?.ticket || null;
  const event = payload?.event || null;
  const showTicketDetails =
    ticket && ['VALID', 'SUCCESS', 'ALREADY_CHECKED_IN', 'CANCELLED', 'REFUNDED'].includes(status);

  const attendeeName = ticket?.owner
    ? `${ticket.owner.firstName || ''} ${ticket.owner.lastName || ''}`.trim() || ticket.owner.email
    : 'Guest Attendee';

  return (
    <div
      style={{
        minHeight: '100vh',
        backgroundColor: '#F5F7FF',
        backgroundImage:
          'radial-gradient(circle at 50% 0%, rgba(36, 87, 255, 0.08) 0%, rgba(245, 247, 255, 0) 65%)',
        display: 'flex',
        flexDirection: 'column',
        alignItems: 'center',
        padding: '20px 16px 40px',
        boxSizing: 'border-box',
      }}
    >
      <style>{`@keyframes spin { from { transform: rotate(0deg); } to { transform: rotate(360deg); } }`}</style>
      {/* Top Bar */}
      <div
        style={{
          width: '100%',
          maxWidth: '480px',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          marginBottom: '16px',
        }}
      >
        <Link to="/home" style={{ textDecoration: 'none', display: 'inline-flex', alignItems: 'center' }}>
          <TickzaLogo size="md" />
        </Link>
        <span
          style={{
            fontSize: '12px',
            fontWeight: 700,
            color: '#2457FF',
            backgroundColor: '#EEF2FF',
            border: '1px solid #C7D2FE',
            padding: '5px 10px',
            borderRadius: '999px',
            display: 'inline-flex',
            alignItems: 'center',
            gap: '6px',
          }}
        >
          <QrCode size={13} />
          Gate Verification
        </span>
      </div>

      {/* Main Verification Card */}
      <div
        style={{
          width: '100%',
          maxWidth: '480px',
          backgroundColor: '#FFFFFF',
          borderRadius: '20px',
          border: '1px solid #E2E8F0',
          boxShadow: '0 16px 40px rgba(15, 23, 42, 0.08)',
          overflow: 'hidden',
        }}
      >
        {status === 'LOADING' ? (
          <div style={{ padding: '56px 24px', textAlign: 'center' }}>
            <div
              style={{
                width: '60px',
                height: '60px',
                borderRadius: '50%',
                backgroundColor: '#EEF2FF',
                color: '#2457FF',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                margin: '0 auto 18px',
              }}
            >
              <Loader2 size={30} className="animate-spin" style={{ animation: 'spin 1s linear infinite' }} />
            </div>
            <h1 style={{ fontSize: '20px', fontWeight: 800, color: '#0F172A', margin: '0 0 8px' }}>
              Verifying Ticket…
            </h1>
            <p style={{ fontSize: '14px', color: '#64748B', margin: 0, lineHeight: 1.5 }}>
              Checking authenticity, signature, and admission status for{' '}
              <strong style={{ color: '#0F172A' }}>{ticketId}</strong>
            </p>
            <style>{`@keyframes spin { from { transform: rotate(0deg); } to { transform: rotate(360deg); } }`}</style>
          </div>
        ) : (
          <>
            {/* Status Header Banner */}
            <div
              style={{
                backgroundColor: theme.bg,
                borderBottom: `2px solid ${theme.border}`,
                padding: '28px 24px 22px',
                textAlign: 'center',
              }}
            >
              <div
                style={{
                  width: '64px',
                  height: '64px',
                  borderRadius: '50%',
                  backgroundColor: theme.iconBg,
                  color: '#FFFFFF',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  margin: '0 auto 14px',
                  boxShadow: '0 8px 20px rgba(15, 23, 42, 0.12)',
                }}
              >
                {renderStatusIcon()}
              </div>

              <div
                style={{
                  display: 'inline-block',
                  fontSize: '11px',
                  fontWeight: 800,
                  letterSpacing: '0.08em',
                  color: theme.subtext,
                  backgroundColor: 'rgba(255, 255, 255, 0.85)',
                  border: `1px solid ${theme.border}`,
                  borderRadius: '999px',
                  padding: '4px 10px',
                  marginBottom: '10px',
                }}
              >
                {theme.badge}
              </div>

              <h1
                style={{
                  fontSize: '22px',
                  fontWeight: 900,
                  color: theme.text,
                  margin: '0 0 8px',
                  letterSpacing: '-0.4px',
                }}
              >
                {theme.title}
              </h1>

              {message && (
                <p
                  style={{
                    fontSize: '14px',
                    color: theme.subtext,
                    margin: 0,
                    lineHeight: 1.5,
                    fontWeight: 500,
                  }}
                >
                  {message}
                </p>
              )}
            </div>

            {/* Body Content */}
            <div style={{ padding: '22px 24px 26px' }}>
              {/* Ticket + Event Details (ONLY when authorized & returned by API) */}
              {showTicketDetails && (
                <div style={{ display: 'flex', flexDirection: 'column', gap: '14px', marginBottom: '20px' }}>
                  {/* Event Summary */}
                  {event && (
                    <div
                      style={{
                        backgroundColor: '#F8FAFC',
                        border: '1px solid #E2E8F0',
                        borderRadius: '14px',
                        padding: '14px 16px',
                        display: 'flex',
                        gap: '12px',
                        alignItems: 'center',
                      }}
                    >
                      <img
                        src={resolveEventCoverImage(event)}
                        onError={handleImageFallback}
                        alt={event.title || 'Event'}
                        style={{
                          width: '68px',
                          height: '68px',
                          borderRadius: '10px',
                          objectFit: 'cover',
                          flexShrink: 0,
                          border: '1px solid #E2E8F0',
                        }}
                      />
                      <div style={{ minWidth: 0, flex: 1 }}>
                        <div style={{ fontSize: '11px', fontWeight: 700, color: '#64748B', textTransform: 'uppercase', letterSpacing: '0.06em', marginBottom: '4px' }}>
                          Event
                        </div>
                        <div style={{ fontSize: '16px', fontWeight: 800, color: '#0F172A', marginBottom: '8px' }}>
                          {event.title}
                        </div>
                        <div style={{ display: 'flex', flexDirection: 'column', gap: '5px', fontSize: '13px', color: '#475569' }}>
                        <div style={{ display: 'flex', alignItems: 'center', gap: '7px' }}>
                          <Calendar size={14} color="#2457FF" />
                          <span>{formatEventDate(event.startDate, event.startTime)}</span>
                        </div>
                        {event.venue && (
                          <div style={{ display: 'flex', alignItems: 'center', gap: '7px' }}>
                            <MapPin size={14} color="#2457FF" />
                            <span>
                              {event.venue}
                              {event.city ? `, ${event.city}` : ''}
                            </span>
                          </div>
                        )}
                        </div>
                      </div>
                    </div>
                  )}

                  {/* Attendee & Pass Info */}
                  <div
                    style={{
                      backgroundColor: '#FFFFFF',
                      border: '1px solid #E2E8F0',
                      borderRadius: '14px',
                      padding: '14px 16px',
                      display: 'flex',
                      flexDirection: 'column',
                      gap: '10px',
                    }}
                  >
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', borderBottom: '1px solid #F1F5F9', paddingBottom: '10px' }}>
                      <div>
                        <div style={{ fontSize: '11px', fontWeight: 700, color: '#64748B', textTransform: 'uppercase' }}>
                          Ticket ID
                        </div>
                        <div style={{ fontSize: '15px', fontWeight: 800, color: '#0F172A', fontFamily: 'monospace' }}>
                          {ticket.ticketNumber}
                        </div>
                      </div>
                      <span
                        style={{
                          fontSize: '12px',
                          fontWeight: 700,
                          color: '#2457FF',
                          backgroundColor: '#EEF2FF',
                          padding: '5px 10px',
                          borderRadius: '8px',
                        }}
                      >
                        {ticket.ticketType || 'General Admission'}
                      </span>
                    </div>

                    <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
                      <div
                        style={{
                          width: '34px',
                          height: '34px',
                          borderRadius: '10px',
                          backgroundColor: '#F1F5F9',
                          display: 'flex',
                          alignItems: 'center',
                          justifyContent: 'center',
                          color: '#334155',
                          flexShrink: 0,
                        }}
                      >
                        <User size={17} />
                      </div>
                      <div style={{ minWidth: 0 }}>
                        <div style={{ fontSize: '14px', fontWeight: 700, color: '#0F172A' }}>
                          {attendeeName}
                        </div>
                        {ticket.owner?.email && (
                          <div style={{ fontSize: '12.5px', color: '#64748B', wordBreak: 'break-word' }}>
                            {ticket.owner.email}
                          </div>
                        )}
                      </div>
                    </div>

                    <div
                      style={{
                        display: 'grid',
                        gridTemplateColumns: 'repeat(2, minmax(0, 1fr))',
                        gap: '8px',
                        paddingTop: '4px',
                      }}
                    >
                      <div style={{ backgroundColor: '#F8FAFC', borderRadius: '10px', padding: '9px 11px' }}>
                        <div style={{ fontSize: '11px', color: '#64748B', fontWeight: 600 }}>Admission</div>
                        <div style={{ fontSize: '13px', fontWeight: 700, color: '#0F172A', display: 'flex', alignItems: 'center', gap: '5px', marginTop: '2px' }}>
                          <Users size={13} color="#2457FF" />
                          {ticket.attendeesCheckedIn || 0} / {ticket.admittedCapacity || 1} Admitted
                        </div>
                      </div>

                      <div style={{ backgroundColor: '#F8FAFC', borderRadius: '10px', padding: '9px 11px' }}>
                        <div style={{ fontSize: '11px', color: '#64748B', fontWeight: 600 }}>Pass / Seating</div>
                        <div style={{ fontSize: '13px', fontWeight: 700, color: '#0F172A', display: 'flex', alignItems: 'center', gap: '5px', marginTop: '2px' }}>
                          <Ticket size={13} color="#2457FF" />
                          {ticket.tableNumber
                            ? `Table ${ticket.tableNumber}`
                            : ticket.seat
                            ? `${ticket.section || 'Sec'} • Seat ${ticket.seat}`
                            : ticket.section || (ticket.admissionType === 'FREE' ? 'Free Pass' : 'Standard')}
                        </div>
                      </div>
                    </div>

                    {ticket.checkedInAt && (
                      <div
                        style={{
                          display: 'flex',
                          alignItems: 'center',
                          gap: '8px',
                          backgroundColor: status === 'SUCCESS' ? '#ECFDF5' : '#FFFBEB',
                          border: `1px solid ${status === 'SUCCESS' ? '#A7F3D0' : '#FDE68A'}`,
                          borderRadius: '10px',
                          padding: '10px 12px',
                          fontSize: '13px',
                          fontWeight: 600,
                          color: status === 'SUCCESS' ? '#065F46' : '#92400E',
                        }}
                      >
                        <Clock size={15} />
                        <span>Checked in at {formatDateTime(ticket.checkedInAt)}</span>
                      </div>
                    )}
                  </div>
                </div>
              )}

              {/* Unauthorized Notice (Zero PII) */}
              {status === 'UNAUTHORIZED' && event?.title && (
                <div
                  style={{
                    backgroundColor: '#F8FAFC',
                    border: '1px solid #E2E8F0',
                    borderRadius: '12px',
                    padding: '12px 14px',
                    marginBottom: '18px',
                    fontSize: '13px',
                    color: '#334155',
                  }}
                >
                  <div>
                    Event: <strong>{event.title}</strong>
                  </div>
                  {user?.email && (
                    <div style={{ marginTop: '4px', color: '#64748B' }}>
                      Signed in as <strong>{user.email}</strong>
                    </div>
                  )}
                </div>
              )}

              {/* Auth Required Notice */}
              {status === 'AUTH_REQUIRED' && (
                <div
                  style={{
                    backgroundColor: '#F8FAFC',
                    border: '1px solid #E2E8F0',
                    borderRadius: '12px',
                    padding: '12px 14px',
                    marginBottom: '18px',
                    fontSize: '13px',
                    color: '#475569',
                  }}
                >
                  Ticket Reference: <strong style={{ color: '#0F172A', fontFamily: 'monospace' }}>{ticketId}</strong>
                </div>
              )}

              {/* Primary Action Controls by State */}
              <div style={{ display: 'flex', flexDirection: 'column', gap: '10px' }}>
                {status === 'VALID' && (
                  <button
                    type="button"
                    onClick={handleConfirmCheckIn}
                    disabled={confirming}
                    style={{
                      width: '100%',
                      minHeight: '52px',
                      borderRadius: '12px',
                      border: 'none',
                      backgroundColor: confirming ? 'rgba(16, 185, 129, 0.7)' : '#10B981',
                      color: '#FFFFFF',
                      fontSize: '16px',
                      fontWeight: 800,
                      cursor: confirming ? 'not-allowed' : 'pointer',
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'center',
                      gap: '8px',
                      boxShadow: '0 8px 20px rgba(16, 185, 129, 0.28)',
                    }}
                  >
                    {confirming ? (
                      <>
                        <Loader2 size={18} style={{ animation: 'spin 1s linear infinite' }} />
                        Checking In…
                      </>
                    ) : (
                      <>
                        <CheckCircle2 size={20} />
                        Confirm Check-In
                      </>
                    )}
                  </button>
                )}

                {status === 'AUTH_REQUIRED' && (
                  <Link
                    to={appendRedirectToPath('/login', currentRelativeUrl)}
                    style={{
                      width: '100%',
                      minHeight: '50px',
                      borderRadius: '12px',
                      backgroundColor: '#2457FF',
                      color: '#FFFFFF',
                      fontSize: '15px',
                      fontWeight: 800,
                      textDecoration: 'none',
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'center',
                      gap: '8px',
                      boxShadow: '0 8px 20px rgba(36, 87, 255, 0.25)',
                    }}
                  >
                    Sign In to Verify Ticket <ArrowRight size={17} />
                  </Link>
                )}

                {status === 'UNAUTHORIZED' && (
                  <button
                    type="button"
                    onClick={handleSwitchAccount}
                    style={{
                      width: '100%',
                      minHeight: '48px',
                      borderRadius: '12px',
                      border: 'none',
                      backgroundColor: '#2457FF',
                      color: '#FFFFFF',
                      fontSize: '15px',
                      fontWeight: 700,
                      cursor: 'pointer',
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'center',
                      gap: '8px',
                    }}
                  >
                    <LogOut size={17} />
                    Sign In With Another Account
                  </button>
                )}

                {status === 'NETWORK_ERROR' && (
                  <button
                    type="button"
                    onClick={verifyTicket}
                    style={{
                      width: '100%',
                      minHeight: '48px',
                      borderRadius: '12px',
                      border: 'none',
                      backgroundColor: '#2457FF',
                      color: '#FFFFFF',
                      fontSize: '15px',
                      fontWeight: 700,
                      cursor: 'pointer',
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'center',
                      gap: '8px',
                    }}
                  >
                    <RefreshCw size={17} />
                    Retry Verification
                  </button>
                )}

                {user && (
                  <div style={{ display: 'flex', gap: '10px', marginTop: '4px' }}>
                    {(isOrganizer || isAdmin) && (
                      <Link
                        to="/organizer/checkin"
                        style={{
                          flex: 1,
                          minHeight: '44px',
                          borderRadius: '10px',
                          border: '1px solid #CBD5E1',
                          backgroundColor: '#F8FAFC',
                          color: '#0F172A',
                          fontSize: '13.5px',
                          fontWeight: 700,
                          textDecoration: 'none',
                          display: 'flex',
                          alignItems: 'center',
                          justifyContent: 'center',
                          gap: '6px',
                        }}
                      >
                        <QrCode size={15} />
                        Gate Scanner
                      </Link>
                    )}

                    <Link
                      to="/home"
                      style={{
                        flex: 1,
                        minHeight: '44px',
                        borderRadius: '10px',
                        border: '1px solid #CBD5E1',
                        backgroundColor: '#FFFFFF',
                        color: '#334155',
                        fontSize: '13.5px',
                        fontWeight: 700,
                        textDecoration: 'none',
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'center',
                      }}
                    >
                      Back to Tickza
                    </Link>
                  </div>
                )}

                {!user && status !== 'AUTH_REQUIRED' && (
                  <Link
                    to="/home"
                    style={{
                      width: '100%',
                      minHeight: '44px',
                      borderRadius: '10px',
                      border: '1px solid #CBD5E1',
                      backgroundColor: '#FFFFFF',
                      color: '#334155',
                      fontSize: '13.5px',
                      fontWeight: 700,
                      textDecoration: 'none',
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'center',
                    }}
                  >
                    Back to Tickza
                  </Link>
                )}
              </div>
            </div>
          </>
        )}
      </div>
    </div>
  );
}
