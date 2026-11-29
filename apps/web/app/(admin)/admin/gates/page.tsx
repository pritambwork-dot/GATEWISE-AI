'use client';

import React, { useState, useEffect, useMemo } from 'react';
import {
  DoorClosed,
  Search,
  CheckCircle2,
  Clock,
  RefreshCw,
} from 'lucide-react';
import { liveSync } from '@/lib/services/live-sync';
import { useLanguage } from '@/lib/contexts/language-context';
import { VerificationEvent } from '@/types';

export default function GatesPage() {
  const { language } = useLanguage();
  const isHi = language === 'hi';
  const [events, setEvents] = useState<VerificationEvent[]>(() => liveSync.getEvents());
  const [searchQuery, setSearchQuery] = useState('');
  const [gateFilter, setGateFilter] = useState<string>('ALL');
  const [refreshing, setRefreshing] = useState(false);

  useEffect(() => {
    setEvents([...liveSync.getEvents()]);
    const unsub = liveSync.subscribe(() => {
      setEvents([...liveSync.getEvents()]);
    });
    liveSync.refreshAdminState().catch(() => {});
    return () => unsub();
  }, []);

  const handleRefresh = async () => {
    setRefreshing(true);
    try {
      await liveSync.refreshAdminState();
      setEvents([...liveSync.getEvents()]);
    } finally {
      setRefreshing(false);
    }
  };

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
    return verifiedFaceEvents.filter((ev) => {
      if (gateFilter !== 'ALL' && ev.gate_id !== gateFilter) return false;
      if (!searchQuery.trim()) return true;
      const q = searchQuery.toLowerCase();
      return (
        String(ev.person_name || '').toLowerCase().includes(q) ||
        String(ev.person_id || '').toLowerCase().includes(q) ||
        String(ev.gate_name || ev.gate_id || '').toLowerCase().includes(q)
      );
    });
  }, [verifiedFaceEvents, gateFilter, searchQuery]);

  const formatTime = (ts?: string) => {
    if (!ts) return '—';
    try {
      return new Date(ts).toLocaleString('en-IN', {
        dateStyle: 'medium',
        timeStyle: 'short',
      });
    } catch {
      return ts;
    }
  };

  return (
    <div className="space-y-6 max-w-7xl mx-auto pb-12">
      {/* Header */}
      <div className="flex flex-col md:flex-row md:items-center md:justify-between gap-4">
        <div>
          <h1 className="text-2xl sm:text-3xl font-bold tracking-tight text-[#172B4D]">
            {isHi ? 'गेट और परिधि' : 'Gates & Perimeter'}
          </h1>
          <p className="text-xs sm:text-sm text-[#718096] mt-1">
            {isHi
              ? 'गार्ड वेब ऐप टर्मिनलों से लाइव सिंक किए गए गेट-वार फेस सत्यापन रिकॉर्ड।'
              : 'Gate-wise face verification records synced live from Guard Web App terminals.'}
          </p>
        </div>

        <button
          type="button"
          onClick={handleRefresh}
          disabled={refreshing}
          className="inline-flex items-center gap-2 px-4 py-2 rounded-full text-xs font-semibold bg-white border border-slate-200 text-[#172B4D] hover:border-[#2F5BFF] transition-colors shadow-[0_4px_20px_rgba(23,43,77,0.05)] cursor-pointer self-start"
        >
          <RefreshCw className={`w-3.5 h-3.5 text-[#2F5BFF] ${refreshing ? 'animate-spin' : ''}`} />
          <span>{isHi ? 'रीफ्रेश करें' : 'Refresh'}</span>
        </button>
      </div>

      {/* Real-Data Metric Cards (0 when empty, never blank) */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="bg-white rounded-2xl p-5 border border-slate-200/80 shadow-[0_4px_20px_rgba(23,43,77,0.05)]">
          <span className="text-xs font-medium text-[#718096]">{isHi ? 'कुल गेट' : 'Total Gates'}</span>
          <div className="mt-2 text-2xl font-bold text-[#172B4D]">{gateOptions.length}</div>
        </div>
        <div className="bg-white rounded-2xl p-5 border border-slate-200/80 shadow-[0_4px_20px_rgba(23,43,77,0.05)]">
          <span className="text-xs font-medium text-[#718096]">{isHi ? 'सक्रिय गेट' : 'Active Gates'}</span>
          <div className="mt-2 text-2xl font-bold text-[#2F5BFF]">{gateOptions.length}</div>
        </div>
        <div className="bg-white rounded-2xl p-5 border border-slate-200/80 shadow-[0_4px_20px_rgba(23,43,77,0.05)]">
          <span className="text-xs font-medium text-[#718096]">{isHi ? 'सफल सत्यापन' : 'Total Successful Verifications'}</span>
          <div className="mt-2 text-2xl font-bold text-[#172B4D]">{verifiedFaceEvents.length}</div>
        </div>
        <div className="bg-white rounded-2xl p-5 border border-slate-200/80 shadow-[0_4px_20px_rgba(23,43,77,0.05)]">
          <span className="text-xs font-medium text-[#718096]">{isHi ? 'आज के सत्यापन' : "Today's Verifications"}</span>
          <div className="mt-2 text-2xl font-bold text-[#2F5BFF]">{todaysCount}</div>
        </div>
      </div>

      {/* Gate-Wise Activity Breakdown */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
        {gateOptions.map((g) => (
          <button
            key={g}
            type="button"
            onClick={() => setGateFilter(gateFilter === g ? 'ALL' : g)}
            className={`text-left p-4 rounded-2xl border transition-all cursor-pointer ${
              gateFilter === g
                ? 'bg-[#EEF2FF] border-[#2F5BFF]'
                : 'bg-white border-slate-200/80 hover:border-[#2F5BFF]/50'
            }`}
          >
            <div className="flex items-center justify-between">
              <span className="font-mono text-xs font-bold text-slate-900">{g}</span>
              <span className="font-mono text-xs font-bold text-[#2F5BFF]">
                {gateCounts[g] ?? 0} verified
              </span>
            </div>
          </button>
        ))}
      </div>

      {/* Filters */}
      <div className="flex flex-col sm:flex-row gap-3">
        <div className="relative flex-1">
          <Search className="w-4 h-4 absolute left-3.5 top-1/2 -translate-y-1/2 text-slate-400" />
          <input
            type="text"
            placeholder="Search by person name, person ID, or gate..."
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            className="w-full pl-10 pr-4 py-2.5 rounded-xl border border-slate-200 bg-white text-xs sm:text-sm text-slate-900 placeholder:text-slate-400 focus:outline-none focus:border-[#2F5BFF]"
          />
        </div>
        <select
          value={gateFilter}
          onChange={(e) => setGateFilter(e.target.value)}
          aria-label="Filter by gate"
          className="px-4 py-2.5 rounded-xl border border-slate-200 bg-white text-xs font-semibold text-slate-700 focus:outline-none focus:border-[#2F5BFF]"
        >
          <option value="ALL">All Gates</option>
          {gateOptions.map((g) => (
            <option key={g} value={g}>
              {g}
            </option>
          ))}
        </select>
      </div>

      {/* Gate-Wise Face Verification Table */}
      <div className="bg-white rounded-2xl border border-slate-200/80 shadow-xs overflow-hidden">
        <div className="px-5 py-4 border-b border-slate-100 flex items-center justify-between">
          <div className="flex items-center gap-2">
            <DoorClosed className="w-4 h-4 text-[#2F5BFF]" />
            <h2 className="text-sm font-bold text-slate-900">
              Gate-Wise Face Verification Records ({filteredEvents.length})
            </h2>
          </div>
          <span className="font-mono text-[11px] text-slate-500">Latest first</span>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="bg-slate-50 border-b border-slate-200 text-[11px] font-mono uppercase text-slate-500">
                <th className="py-3 px-4">Person Name</th>
                <th className="py-3 px-4">Person ID</th>
                <th className="py-3 px-4">Gate</th>
                <th className="py-3 px-4">Verification Time</th>
                <th className="py-3 px-4">Status</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 text-xs">
              {filteredEvents.length === 0 ? (
                <tr>
                  <td colSpan={5} className="py-12 text-center text-slate-400">
                    No successful face verifications recorded for the selected gate yet.
                  </td>
                </tr>
              ) : (
                filteredEvents.map((ev) => (
                  <tr key={ev.id} className="hover:bg-slate-50/70">
                    <td className="py-3 px-4 font-semibold text-slate-900">
                      {ev.person_name || 'Verified Subject'}
                    </td>
                    <td className="py-3 px-4 font-mono text-slate-600">
                      {ev.person_id ? ev.person_id.slice(0, 8).toUpperCase() : '—'}
                    </td>
                    <td className="py-3 px-4 font-mono font-semibold text-[#2F5BFF]">
                      {ev.gate_name || ev.gate_id || 'GATE-01'}
                    </td>
                    <td className="py-3 px-4 font-mono text-slate-600">
                      <span className="inline-flex items-center gap-1.5">
                        <Clock className="w-3.5 h-3.5 text-slate-400" />
                        {formatTime(ev.timestamp)}
                      </span>
                    </td>
                    <td className="py-3 px-4">
                      <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[11px] font-bold bg-[#EEF2FF] text-[#2F5BFF]">
                        <CheckCircle2 className="w-3 h-3" />
                        Verified
                      </span>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
