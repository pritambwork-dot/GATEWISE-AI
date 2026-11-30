'use client';

import React, { useState, useEffect, useMemo } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import {
  DoorClosed,
  Search,
  CheckCircle2,
  Clock,
  RefreshCw,
  ShieldCheck,
  Sparkles,
  UserCheck,
  Calendar,
  Building2,
  Phone,
  Mail,
  BadgeCheck,
} from 'lucide-react';
import { liveSync } from '@/lib/services/live-sync';
import { useLanguage } from '@/lib/contexts/language-context';
import { VerificationEvent, RegisteredPerson } from '@/types';

export default function GatesPage() {
  const { language } = useLanguage();
  const isHi = language === 'hi';
  const [events, setEvents] = useState<VerificationEvent[]>(() => liveSync.getEvents());
  const [persons, setPersons] = useState<RegisteredPerson[]>(() => liveSync.getPersons());
  const [searchQuery, setSearchQuery] = useState('');
  const [gateFilter, setGateFilter] = useState<string>('ALL');
  const [dateFilter, setDateFilter] = useState<'ALL' | 'TODAY' | '7D'>('ALL');
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [refreshing, setRefreshing] = useState(false);

  useEffect(() => {
    setEvents([...liveSync.getEvents()]);
    setPersons([...liveSync.getPersons()]);
    const unsub = liveSync.subscribe(() => {
      setEvents([...liveSync.getEvents()]);
      setPersons([...liveSync.getPersons()]);
    });
    liveSync.refreshAdminState().catch(() => {});
    return () => unsub();
  }, []);

  const handleRefresh = async () => {
    setRefreshing(true);
    try {
      await liveSync.refreshAdminState();
      setEvents([...liveSync.getEvents()]);
      setPersons([...liveSync.getPersons()]);
    } finally {
      setRefreshing(false);
    }
  };

  const findPerson = useMemo(() => {
    const byId = new Map<string, RegisteredPerson>();
    const byCode = new Map<string, RegisteredPerson>();
    const byName = new Map<string, RegisteredPerson>();
    persons.forEach((p) => {
      if (p.id) byId.set(p.id, p);
      if (p.person_code) byCode.set(p.person_code.toUpperCase(), p);
      if (p.full_name) byName.set(p.full_name.trim().toLowerCase(), p);
    });
    return (ev: VerificationEvent | null): RegisteredPerson | undefined => {
      if (!ev) return undefined;
      if (ev.person_id && byId.has(ev.person_id)) return byId.get(ev.person_id);
      if (ev.person_id && byCode.has(ev.person_id.toUpperCase())) return byCode.get(ev.person_id.toUpperCase());
      if (ev.person_name && byName.has(ev.person_name.trim().toLowerCase())) {
        return byName.get(ev.person_name.trim().toLowerCase());
      }
      return undefined;
    };
  }, [persons]);

  // Only show successful face verifications (never record failed attempts as Verified)
  const verifiedFaceEvents = useMemo(() => {
    return events
      .filter((ev) => {
        const outcome = String(ev.outcome || '').toUpperCase();
        return outcome.includes('VERIFIED') && Boolean(ev.person_id || ev.person_name);
      })
      .sort((a, b) => new Date(b.timestamp).getTime() - new Date(a.timestamp).getTime());
  }, [events]);

  const gateOptions = useMemo(() => {
    const set = new Set<string>(['GATE-01', 'GATE-02', 'GATE-03']);
    verifiedFaceEvents.forEach((ev) => {
      if (ev.gate_id) set.add(ev.gate_id);
    });
    return Array.from(set).sort();
  }, [verifiedFaceEvents]);

  const gateCounts = useMemo(() => {
    const map: Record<string, number> = {};
    gateOptions.forEach((g) => {
      map[g] = 0;
    });
    verifiedFaceEvents.forEach((ev) => {
      const g = ev.gate_id || 'GATE-01';
      map[g] = (map[g] || 0) + 1;
    });
    return map;
  }, [gateOptions, verifiedFaceEvents]);

  const todaysCount = useMemo(() => {
    const todayStr = new Date().toDateString();
    return verifiedFaceEvents.filter((ev) => {
      if (!ev.timestamp) return false;
      return new Date(ev.timestamp).toDateString() === todayStr;
    }).length;
  }, [verifiedFaceEvents]);

  const filteredEvents = useMemo(() => {
    const now = Date.now();
    const todayStr = new Date().toDateString();

    return verifiedFaceEvents.filter((ev) => {
      if (gateFilter !== 'ALL' && ev.gate_id !== gateFilter) return false;

      if (dateFilter === 'TODAY') {
        if (!ev.timestamp || new Date(ev.timestamp).toDateString() !== todayStr) return false;
      } else if (dateFilter === '7D') {
        const ts = ev.timestamp ? new Date(ev.timestamp).getTime() : 0;
        if (!ts || now - ts > 7 * 24 * 60 * 60 * 1000) return false;
      }

      if (!searchQuery.trim()) return true;
      const q = searchQuery.toLowerCase();
      return (
        String(ev.person_name || '').toLowerCase().includes(q) ||
        String(ev.person_id || '').toLowerCase().includes(q) ||
        String(ev.gate_name || ev.gate_id || '').toLowerCase().includes(q)
      );
    });
  }, [verifiedFaceEvents, gateFilter, dateFilter, searchQuery]);

  const selectedEvent = useMemo(() => {
    if (filteredEvents.length === 0) return null;
    return filteredEvents.find((ev) => ev.id === selectedId) || filteredEvents[0];
  }, [filteredEvents, selectedId]);

  const formatTime = (ts?: string) => {
    if (!ts) return '—';
    try {
      return new Date(ts).toLocaleString(isHi ? 'hi-IN' : 'en-IN', {
        dateStyle: 'medium',
        timeStyle: 'short',
      });
    } catch {
      return ts;
    }
  };

  const metricCards = [
    {
      label: isHi ? 'कुल गेट' : 'Total Gates',
      value: gateOptions.length,
      icon: DoorClosed,
      accent: 'text-[#172B4D]',
      badge: isHi ? 'पंजीकृत' : 'Registered',
    },
    {
      label: isHi ? 'सक्रिय गेट' : 'Active Gates',
      value: gateOptions.length,
      icon: ShieldCheck,
      accent: 'text-[#2F5BFF]',
      badge: isHi ? 'ऑनलाइन' : 'Operational',
    },
    {
      label: isHi ? 'सफल सत्यापन' : 'Total Successful Verifications',
      value: verifiedFaceEvents.length,
      icon: UserCheck,
      accent: 'text-[#172B4D]',
      badge: isHi ? 'लाइव सिंक' : 'Live Synced',
    },
    {
      label: isHi ? 'आज के सत्यापन' : "Today's Verifications",
      value: todaysCount,
      icon: Sparkles,
      accent: 'text-[#2F5BFF]',
      badge: isHi ? 'आज' : 'Today',
    },
  ];

  const activeFilterCount =
    (gateFilter !== 'ALL' ? 1 : 0) +
    (dateFilter !== 'ALL' ? 1 : 0) +
    (searchQuery.trim() ? 1 : 0);

  return (
    <div className="space-y-6 pb-12">
      {/* Header Row */}
      <div className="flex flex-col md:flex-row md:items-center md:justify-between gap-4">
        <div>
          <h1 className="text-2xl sm:text-3xl font-extrabold tracking-tight text-[#172B4D]">
            {isHi ? 'गेट और परिधि' : 'Gates & Perimeter'}
          </h1>
          <p className="text-xs sm:text-sm text-[#64748B] mt-1">
            {isHi
              ? 'गार्ड वेब ऐप टर्मिनलों से लाइव सिंक किए गए गेट-वार फेस सत्यापन रिकॉर्ड।'
              : 'Gate-wise face verification records synced live from Guard Web App terminals.'}
          </p>
        </div>

        <button
          type="button"
          onClick={handleRefresh}
          disabled={refreshing}
          className="inline-flex items-center gap-2 px-5 py-2.5 rounded-full text-xs font-bold bg-gradient-to-r from-[#2F5BFF] to-[#12B5A6] text-white shadow-[0_10px_24px_rgba(47,91,255,0.28)] hover:opacity-95 transition-all cursor-pointer self-start"
        >
          <RefreshCw className={`w-3.5 h-3.5 ${refreshing ? 'animate-spin' : ''}`} />
          <span>{isHi ? 'रीफ्रेश करें' : 'Refresh'}</span>
        </button>
      </div>

      {/* FINNOVA Top 4 Metric Cards */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        {metricCards.map((card, idx) => {
          const Icon = card.icon;
          return (
            <motion.div
              key={card.label}
              initial={{ opacity: 0, y: 12 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.24, delay: idx * 0.05 }}
              whileHover={{ y: -3 }}
              className="bg-white rounded-[24px] p-5 border border-[#E2E8F0] shadow-[0_10px_30px_rgba(10,14,26,0.04)] flex flex-col justify-between gap-4"
            >
              <div className="flex items-start justify-between gap-2">
                <span className="text-xs font-semibold text-[#64748B] leading-snug">
                  {card.label}
                </span>
                <span className="w-9 h-9 rounded-full bg-[#2F5BFF]/10 text-[#2F5BFF] flex items-center justify-center shrink-0">
                  <Icon className="w-4 h-4" />
                </span>
              </div>
              <div className="flex items-end justify-between">
                <span className={`text-3xl font-extrabold tracking-tight ${card.accent}`}>
                  {card.value}
                </span>
                <span className="text-[11px] font-semibold px-2.5 py-1 rounded-full bg-[#F8FAFC] text-[#2F5BFF]">
                  {card.badge}
                </span>
              </div>
            </motion.div>
          );
        })}
      </div>

      {/* Rounded Filter Bar + Gate Chips */}
      <div className="bg-white rounded-[24px] p-4 border border-[#E2E8F0] shadow-[0_8px_24px_rgba(10,14,26,0.03)] space-y-3">
        <div className="flex flex-col lg:flex-row lg:items-center gap-3">
          <div className="flex items-center gap-2 text-xs font-bold text-[#172B4D] shrink-0 pr-2">
            <span>{isHi ? 'सक्रिय फ़िल्टर' : 'Active filters'}</span>
            <span className="w-6 h-6 rounded-full bg-[#0A0E1A] text-white text-[11px] flex items-center justify-center">
              {activeFilterCount}
            </span>
          </div>

          {/* Gate Filter Select */}
          <select
            value={gateFilter}
            onChange={(e) => setGateFilter(e.target.value)}
            aria-label={isHi ? 'गेट चुनें' : 'Filter by gate'}
            className="px-4 py-2.5 rounded-full border border-[#E2E8F0] bg-[#F8FAFC] text-xs font-semibold text-[#172B4D] focus:outline-none focus:border-[#2F5BFF] cursor-pointer"
          >
            <option value="ALL">{isHi ? 'सभी गेट' : 'All Gates'}</option>
            {gateOptions.map((g) => (
              <option key={g} value={g}>
                {g} ({gateCounts[g] ?? 0})
              </option>
            ))}
          </select>

          {/* Date Range Filter */}
          <div className="flex items-center gap-1 p-1 rounded-full bg-[#F8FAFC] border border-[#E2E8F0] shrink-0">
            {(
              [
                { id: 'ALL', label: isHi ? 'सभी समय' : 'All Time' },
                { id: 'TODAY', label: isHi ? 'आज' : 'Today' },
                { id: '7D', label: isHi ? '7 दिन' : '7 Days' },
              ] as const
            ).map((opt) => (
              <button
                key={opt.id}
                type="button"
                onClick={() => setDateFilter(opt.id)}
                className={`px-3.5 py-1.5 rounded-full text-xs font-semibold transition-all cursor-pointer ${
                  dateFilter === opt.id
                    ? 'bg-gradient-to-r from-[#2F5BFF] to-[#12B5A6] text-white shadow-xs'
                    : 'text-[#64748B] hover:text-[#172B4D]'
                }`}
              >
                {opt.label}
              </button>
            ))}
          </div>

          {/* Search Box */}
          <div className="relative flex-1">
            <Search className="w-4 h-4 absolute left-4 top-1/2 -translate-y-1/2 text-[#64748B]" />
            <input
              type="text"
              placeholder={
                isHi
                  ? 'नाम, आईडी या गेट से खोजें...'
                  : 'Search by person name, person ID, or gate...'
              }
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              className="w-full pl-10 pr-4 py-2.5 rounded-full border border-[#E2E8F0] bg-[#F8FAFC] text-xs sm:text-sm text-[#172B4D] placeholder:text-[#64748B] focus:outline-none focus:bg-white focus:border-[#2F5BFF]"
            />
          </div>
        </div>

        {/* Gate Quick-Select Pills */}
        <div className="flex flex-wrap items-center gap-2 pt-1">
          {gateOptions.map((g) => {
            const active = gateFilter === g;
            return (
              <button
                key={g}
                type="button"
                onClick={() => setGateFilter(active ? 'ALL' : g)}
                className={`inline-flex items-center gap-2 px-4 py-1.5 rounded-full text-xs font-semibold transition-all cursor-pointer ${
                  active
                    ? 'bg-[#0A0E1A] text-white shadow-xs'
                    : 'bg-[#F8FAFC] text-[#172B4D] hover:bg-[#E2E8F0]'
                }`}
              >
                <span className="font-mono">{g}</span>
                <span
                  className={`px-2 py-0.5 rounded-full text-[10px] font-bold ${
                    active ? 'bg-[#2F5BFF] text-white' : 'bg-white text-[#2F5BFF]'
                  }`}
                >
                  {gateCounts[g] ?? 0}
                </span>
              </button>
            );
          })}
        </div>
      </div>

      {/* FINNOVA Signature Dark-Navy & Electric-Violet Split-Panel */}
      <div className="bg-[#0A0E1A] rounded-[28px] p-4 sm:p-6 shadow-[0_24px_60px_rgba(10,14,26,0.18)] grid grid-cols-1 lg:grid-cols-12 gap-5">
        {/* Left List: Gate-Wise Face Verification Feed */}
        <div className="lg:col-span-5 flex flex-col gap-3">
          <div className="flex items-center justify-between px-2 pt-1">
            <h2 className="text-sm font-bold text-white flex items-center gap-2">
              <DoorClosed className="w-4 h-4 text-[#12B5A6]" />
              <span>
                {isHi ? 'गेट-वार सत्यापन रिकॉर्ड' : 'Gate Verification Activity'}
              </span>
            </h2>
            <span className="px-2.5 py-0.5 rounded-full bg-white/10 text-xs font-bold text-white">
              {filteredEvents.length}
            </span>
          </div>

          <div className="max-h-[460px] overflow-y-auto space-y-2.5 pr-1">
            {filteredEvents.length === 0 ? (
              <div className="rounded-2xl bg-[#22243D] p-8 text-center text-xs text-slate-300">
                {isHi
                  ? 'चयनित फ़िल्टर के लिए कोई सफल फेस सत्यापन रिकॉर्ड नहीं मिला।'
                  : 'No successful face verifications recorded for the selected filters yet.'}
              </div>
            ) : (
              filteredEvents.map((ev) => {
                const isSelected = selectedEvent?.id === ev.id;
                const matched = findPerson(ev);
                const photoUrl = matched?.photo_url || matched?.photos?.[0]?.url;
                const initials = (ev.person_name || 'S')
                  .split(' ')
                  .slice(0, 2)
                  .map((p) => p.charAt(0).toUpperCase())
                  .join('');

                return (
                  <motion.button
                    key={ev.id}
                    type="button"
                    onClick={() => setSelectedId(ev.id)}
                    whileHover={{ x: 2 }}
                    className={`w-full text-left rounded-2xl p-3.5 transition-all cursor-pointer flex items-center justify-between gap-3 ${
                      isSelected
                        ? 'bg-gradient-to-r from-[#2F5BFF] to-[#12B5A6] text-white shadow-[0_12px_28px_rgba(47,91,255,0.38)]'
                        : 'bg-[#22243D] hover:bg-[#2A2C4A] text-white'
                    }`}
                  >
                    <div className="flex items-center gap-3 min-w-0">
                      {photoUrl ? (
                        <img
                          src={photoUrl}
                          alt={ev.person_name || 'Person'}
                          className="w-10 h-10 rounded-full object-cover shrink-0 ring-2 ring-white/25 bg-[#0A0E1A]"
                        />
                      ) : (
                        <span
                          className={`w-10 h-10 rounded-full flex items-center justify-center text-xs font-bold shrink-0 ${
                            isSelected
                              ? 'bg-white/20 text-white'
                              : 'bg-[#2F5BFF]/25 text-[#93B4FF]'
                          }`}
                        >
                          {initials}
                        </span>
                      )}
                      <div className="min-w-0">
                        <div className="text-xs sm:text-sm font-bold truncate">
                          {ev.person_name || matched?.full_name || 'Verified Subject'}
                        </div>
                        <div
                          className={`text-[11px] font-mono truncate ${
                            isSelected ? 'text-white/80' : 'text-slate-400'
                          }`}
                        >
                          {ev.gate_name || ev.gate_id || 'GATE-01'}
                        </div>
                      </div>
                    </div>

                    <div className="flex flex-col items-end shrink-0 gap-1">
                      <span
                        className={`px-2.5 py-0.5 rounded-full text-[10px] font-bold ${
                          isSelected
                            ? 'bg-white text-[#2F5BFF]'
                            : 'bg-white/10 text-emerald-300'
                        }`}
                      >
                        {isHi ? 'सत्यापित' : 'Verified'}
                      </span>
                      <span
                        className={`text-[10px] font-mono ${
                          isSelected ? 'text-white/80' : 'text-slate-400'
                        }`}
                      >
                        {matched?.person_code || ev.person_id || '—'}
                      </span>
                    </div>
                  </motion.button>
                );
              })
            )}
          </div>
        </div>

        {/* Right Panel: Selected Verification Detail Card */}
        <div className="lg:col-span-7 bg-[#0A0E1A] rounded-[22px] p-6 sm:p-8 text-white flex flex-col justify-between min-h-[380px] border border-white/[0.06] shadow-[0_18px_40px_rgba(10,14,26,0.4)]">
          <AnimatePresence mode="wait">
            {selectedEvent ? (() => {
              const selectedPerson = findPerson(selectedEvent);
              const selectedPhotoUrl =
                selectedPerson?.photo_url ||
                selectedPerson?.photos?.find((ph) => ph.is_primary)?.url ||
                selectedPerson?.photos?.[0]?.url;

              return (
              <motion.div
                key={selectedEvent.id}
                initial={{ opacity: 0, y: 8 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: -6 }}
                transition={{ duration: 0.18 }}
                className="flex flex-col justify-between h-full gap-5"
              >
                {/* Top — Person Photo + Identity Header */}
                <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-4">
                  <div className="flex items-start gap-4">
                    {/* Person Photo — large, prominent */}
                    {selectedPhotoUrl ? (
                      <img
                        src={selectedPhotoUrl}
                        alt={selectedEvent.person_name || 'Verified Person'}
                        className="w-24 h-24 sm:w-28 sm:h-28 rounded-2xl object-cover shrink-0 ring-2 ring-[#2F5BFF]/60 shadow-[0_8px_24px_rgba(0,0,0,0.5)] bg-[#22243D]"
                        onError={(e) => {
                          (e.target as HTMLImageElement).style.display = 'none';
                          (e.target as HTMLImageElement).nextElementSibling?.removeAttribute('style');
                        }}
                      />
                    ) : null}
                    {/* Fallback initials avatar — hidden if photo loads */}
                    <div
                      className="w-24 h-24 sm:w-28 sm:h-28 rounded-2xl bg-gradient-to-br from-[#2F5BFF]/30 to-[#12B5A6]/20 flex items-center justify-center text-3xl font-extrabold text-white shrink-0 ring-2 ring-[#2F5BFF]/30"
                      style={{ display: selectedPhotoUrl ? 'none' : undefined }}
                    >
                      {(selectedEvent.person_name || 'V').charAt(0).toUpperCase()}
                    </div>

                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-2 mb-1">
                        <span className="text-[10px] uppercase tracking-widest text-[#64748B] font-bold">
                          {isHi ? 'फेस सत्यापन विवरण' : 'Face Verification Details'}
                        </span>
                        {selectedPerson?.category && (
                          <span className="px-2 py-0.5 rounded-full bg-[#2F5BFF]/20 text-[#93B4FF] text-[10px] font-bold uppercase tracking-wide border border-[#2F5BFF]/20">
                            {selectedPerson.category}
                          </span>
                        )}
                      </div>
                      <h3 className="text-xl sm:text-2xl font-extrabold tracking-tight text-white leading-tight">
                        {selectedEvent.person_name || selectedPerson?.full_name || 'Verified Subject'}
                      </h3>
                      <div className="text-xs font-mono text-[#64748B] mt-1">
                        ID: {selectedPerson?.person_code || selectedEvent.person_id || '—'}
                      </div>
                      {selectedPerson?.designation && (
                        <div className="text-xs text-[#94A3B8] mt-0.5 truncate">
                          {selectedPerson.designation}
                          {selectedPerson?.department ? ` · ${selectedPerson.department}` : ''}
                        </div>
                      )}
                    </div>
                  </div>

                  <span className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-full bg-emerald-500/15 text-emerald-400 border border-emerald-500/25 text-xs font-extrabold self-start shrink-0">
                    <CheckCircle2 className="w-3.5 h-3.5" />
                    {isHi ? 'सत्यापित' : 'Verified'}
                  </span>
                </div>

                {/* Person Info Strip */}
                <div className="bg-white/[0.04] rounded-2xl p-4 border border-white/[0.07] grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs">
                  <div className="flex items-start gap-2.5 min-w-0">
                    <Building2 className="w-4 h-4 text-[#64748B] shrink-0 mt-0.5" />
                    <div className="min-w-0">
                      <div className="text-[10px] uppercase tracking-wider text-[#475569] font-semibold mb-0.5">
                        {isHi ? 'विभाग / पद' : 'Department & Role'}
                      </div>
                      <div className="font-bold text-white truncate">
                        {selectedPerson?.department || selectedPerson?.category || 'IIM Sambalpur'}
                      </div>
                      {selectedPerson?.designation && (
                        <div className="text-[11px] text-[#94A3B8] truncate mt-0.5">
                          {selectedPerson.designation}
                        </div>
                      )}
                    </div>
                  </div>

                  <div className="flex items-start gap-2.5 min-w-0">
                    {selectedPerson?.phone ? (
                      <Phone className="w-4 h-4 text-[#64748B] shrink-0 mt-0.5" />
                    ) : (
                      <Mail className="w-4 h-4 text-[#64748B] shrink-0 mt-0.5" />
                    )}
                    <div className="min-w-0">
                      <div className="text-[10px] uppercase tracking-wider text-[#475569] font-semibold mb-0.5">
                        {isHi ? 'संपर्क' : 'Contact'}
                      </div>
                      <div className="font-bold text-white truncate">
                        {selectedPerson?.phone || selectedPerson?.email || '—'}
                      </div>
                      {selectedPerson?.phone && selectedPerson?.email && (
                        <div className="text-[11px] text-[#94A3B8] truncate mt-0.5">
                          {selectedPerson.email}
                        </div>
                      )}
                    </div>
                  </div>

                  <div className="flex items-start gap-2.5 min-w-0">
                    <BadgeCheck className="w-4 h-4 text-[#64748B] shrink-0 mt-0.5" />
                    <div className="min-w-0">
                      <div className="text-[10px] uppercase tracking-wider text-[#475569] font-semibold mb-0.5">
                        {isHi ? 'प्रवेश स्थिति' : 'Access Status'}
                      </div>
                      <div className="font-bold text-emerald-400 truncate">
                        {selectedPerson?.access_status || selectedPerson?.account_status || 'AUTHORIZED'}
                      </div>
                    </div>
                  </div>
                </div>

                {/* Middle Glass Metric Cards */}
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3.5">
                  <div className="bg-white/[0.05] rounded-2xl p-4 border border-white/[0.07]">
                    <div className="flex items-center gap-1.5 text-[11px] text-[#64748B] font-medium">
                      <DoorClosed className="w-3.5 h-3.5 text-[#2F5BFF]" />
                      <span>{isHi ? 'गेट स्थान' : 'Gate Location'}</span>
                    </div>
                    <div className="mt-2 text-base font-extrabold font-mono text-white">
                      {selectedEvent.gate_name || selectedEvent.gate_id || 'GATE-01'}
                    </div>
                    <div className="text-[11px] text-[#475569] font-mono mt-0.5">
                      {selectedEvent.gate_id || 'GATE-01'}
                    </div>
                  </div>

                  <div className="bg-white/[0.05] rounded-2xl p-4 border border-white/[0.07]">
                    <div className="flex items-center gap-1.5 text-[11px] text-[#64748B] font-medium">
                      <Calendar className="w-3.5 h-3.5 text-[#12B5A6]" />
                      <span>{isHi ? 'सत्यापन समय' : 'Verification Time'}</span>
                    </div>
                    <div className="mt-2 text-sm font-bold leading-snug text-white">
                      {formatTime(selectedEvent.timestamp)}
                    </div>
                  </div>

                  <div className="bg-white/[0.05] rounded-2xl p-4 border border-white/[0.07]">
                    <div className="flex items-center gap-1.5 text-[11px] text-[#64748B] font-medium">
                      <ShieldCheck className="w-3.5 h-3.5 text-[#2F5BFF]" />
                      <span>{isHi ? 'गार्ड टर्मिनल' : 'Guard Terminal'}</span>
                    </div>
                    <div className="mt-2 text-sm font-bold truncate text-white">
                      {selectedEvent.guard_name || selectedEvent.guard_id || (isHi ? 'गार्ड वेब ऐप' : 'Guard Web App')}
                    </div>
                    <div className="text-[11px] text-[#12B5A6] font-mono mt-0.5">
                      {selectedEvent.similarity_score
                        ? `${isHi ? 'मिलान' : 'Match'}: ${Math.round(selectedEvent.similarity_score * 100)}%`
                        : isHi
                        ? 'सफल मिलान'
                        : 'Confirmed Match'}
                    </div>
                  </div>
                </div>

                {/* Bottom Footer Bar */}
                <div className="pt-4 border-t border-white/[0.07] flex flex-wrap items-center justify-between gap-3 text-xs text-[#64748B]">
                  <div className="flex items-center gap-2 font-mono">
                    <Clock className="w-3.5 h-3.5" />
                    <span>
                      {isHi ? 'रिकॉर्ड आईडी' : 'Event Ref'}: {selectedEvent.id.slice(0, 12)}
                    </span>
                  </div>
                  <span className="px-3 py-1 rounded-full bg-[#2F5BFF]/10 text-[#93B4FF] border border-[#2F5BFF]/15 text-[11px] font-semibold">
                    {isHi ? 'रियल-टाइम गेट सिंक सक्रिय' : 'Real-Time Gate Sync Active'}
                  </span>
                </div>
              </motion.div>
              );
            })() : (
              <div className="flex-1 flex flex-col items-center justify-center text-center py-12 text-[#475569]">
                <DoorClosed className="w-10 h-10 mb-3 opacity-50" />
                <div className="text-sm font-bold text-white/60">
                  {isHi ? 'कोई सत्यापन चयनित नहीं' : 'No Verification Selected'}
                </div>
                <p className="text-xs text-[#475569] mt-1 max-w-xs">
                  {isHi
                    ? 'विवरण देखने के लिए बाईं सूची से किसी भी फेस सत्यापन रिकॉर्ड को चुनें।'
                    : 'Select a face verification record from the left activity list to inspect gate details.'}
                </p>
              </div>
            )}
          </AnimatePresence>
        </div>
      </div>
    </div>
  );
}
