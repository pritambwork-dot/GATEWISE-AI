'use client';

import React, { useState, useEffect, useMemo } from 'react';
import Link from 'next/link';
import { motion } from 'framer-motion';
import {
  Hexagon,
  RefreshCw,
  Image as ImageIcon,
  Clock,
  CheckCircle2,
  XCircle,
  Sparkles,
} from 'lucide-react';
import { liveSync } from '@/lib/services/live-sync';
import { useLanguage } from '@/lib/contexts/language-context';

export default function VerificationEventPage() {
  const { language } = useLanguage();
  const isHi = language === 'hi';
  const [people, setPeople] = useState(() => liveSync.getPersons());
  const [requests, setRequests] = useState(() => liveSync.getRegistrationRequests());
  const [events, setEvents] = useState(() => liveSync.getEvents());
  const [refreshing, setRefreshing] = useState(false);

  useEffect(() => {
    const sync = () => {
      setPeople([...liveSync.getPersons()]);
      setRequests([...liveSync.getRegistrationRequests()]);
      setEvents([...liveSync.getEvents()]);
    };
    sync();
    const unsub = liveSync.subscribe(sync);
    liveSync.refreshAdminState().catch(() => {});
    return () => unsub();
  }, []);

  const photoMetrics = useMemo(() => {
    const withPhotos = people.filter((p) => Boolean(p.photo_url));
    const total = withPhotos.length;
    const pending = requests.filter((r) => r.status === 'PENDING_APPROVAL').length;
    const approved = withPhotos.filter((p) => p.enrollment_status === 'COMPLETED').length;
    const rejected =
      withPhotos.filter((p) => p.enrollment_status === 'FAILED').length +
      requests.filter((r) => r.status === 'REJECTED').length;
    const todayStr = new Date().toDateString();
    const reviewedToday = requests.filter(
      (r) =>
        (r.status === 'APPROVED' || r.status === 'REJECTED') &&
        r.submitted_at &&
        new Date(r.submitted_at).toDateString() === todayStr,
    ).length;
    return { total, pending, approved, rejected, reviewedToday };
  }, [people, requests]);

  const outcomeCounts = useMemo(() => {
    const permitted = events.filter((e) => String(e.outcome || '').includes('VERIFIED')).length;
    const denied = events.filter((e) => String(e.outcome || '').includes('DENIED')).length;
    const pending = requests.filter((r) => r.status === 'PENDING_APPROVAL').length;
    const total = Math.max(permitted + denied + pending, 1);
    return {
      permitted,
      denied,
      pending,
      permittedPct: Math.round((permitted / total) * 100),
      deniedPct: Math.round((denied / total) * 100),
      pendingPct: Math.round((pending / total) * 100),
    };
  }, [events, requests]);

  const latestEvent = useMemo(() => {
    if (!events.length) return null;
    return [...events].sort(
      (a, b) => new Date(b.timestamp).getTime() - new Date(a.timestamp).getTime(),
    )[0];
  }, [events]);

  const metricCards = [
    {
      label: isHi ? 'कुल फोटो' : 'Total Photographs',
      value: photoMetrics.total,
      icon: ImageIcon,
      color: 'text-[#17182B]',
      iconBg: 'bg-[#6750E8]/10 text-[#6750E8]',
    },
    {
      label: isHi ? 'समीक्षा लंबित' : 'Pending Review',
      value: photoMetrics.pending,
      icon: Clock,
      color: 'text-amber-600',
      iconBg: 'bg-amber-500/10 text-amber-600',
    },
    {
      label: isHi ? 'स्वीकृत' : 'Approved',
      value: photoMetrics.approved,
      icon: CheckCircle2,
      color: 'text-[#6750E8]',
      iconBg: 'bg-[#6750E8]/10 text-[#6750E8]',
    },
    {
      label: isHi ? 'अस्वीकृत' : 'Rejected',
      value: photoMetrics.rejected,
      icon: XCircle,
      color: 'text-rose-600',
      iconBg: 'bg-rose-500/10 text-rose-600',
    },
    {
      label: isHi ? 'आज समीक्षा किए गए' : 'Reviewed Today',
      value: photoMetrics.reviewedToday,
      icon: Sparkles,
      color: 'text-[#17182B]',
      iconBg: 'bg-[#191A2E]/10 text-[#191A2E]',
    },
  ];

  return (
    <div className="space-y-6 pb-12">
      {/* Page Title & Controls */}
      <div className="flex flex-col md:flex-row md:items-center md:justify-between gap-4">
        <div>
          <div className="flex flex-wrap items-center gap-2.5">
            <h1 className="text-2xl sm:text-3xl font-extrabold tracking-tight text-[#17182B]">
              {isHi ? 'सत्यापन केंद्र' : 'Verification Centre'}
            </h1>
            <span className="inline-flex items-center px-3 py-1 rounded-full text-xs font-semibold bg-[#6750E8]/10 text-[#6750E8]">
              {isHi ? 'पुष्ट मुख्य क्षमता' : 'Confirmed core capability'}
            </span>
          </div>
          <p className="text-xs sm:text-sm text-[#74758A] mt-1">
            {isHi
              ? 'कैप्चर से अंतिम निर्णय तक एकल सत्यापन प्रवाह और फोटो समीक्षा मेट्रिक्स।'
              : 'One event from capture to final outcome with real-time photograph review metrics.'}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <Link
            href="/admin/repository"
            className="px-5 py-2.5 rounded-full text-xs font-bold bg-gradient-to-r from-[#6750E8] to-[#8875F5] text-white shadow-[0_10px_24px_rgba(103,80,232,0.28)] hover:opacity-95 transition-all"
          >
            {isHi ? 'फोटो समीक्षा' : 'Photograph review'}
          </Link>
          <Link
            href="/admin/audit"
            className="px-4 py-2.5 rounded-full text-xs font-semibold bg-white border border-[#ECEAF6] text-[#17182B] hover:border-[#6750E8]/35 transition-colors shadow-xs"
          >
            {isHi ? 'ऑडिट इतिहास' : 'Audit history'}
          </Link>
          <button
            type="button"
            onClick={async () => {
              setRefreshing(true);
              try {
                await liveSync.refreshAdminState();
              } finally {
                setRefreshing(false);
              }
            }}
            className="inline-flex items-center gap-1.5 px-4 py-2.5 rounded-full text-xs font-semibold bg-white border border-[#ECEAF6] text-[#17182B] hover:border-[#6750E8]/35 transition-colors shadow-xs cursor-pointer"
          >
            <RefreshCw className={`w-3.5 h-3.5 text-[#6750E8] ${refreshing ? 'animate-spin' : ''}`} />
            <span>{isHi ? 'रीफ्रेश' : 'Refresh'}</span>
          </button>
        </div>
      </div>

      {/* Photograph Review Metrics (5 FINNOVA Cards) */}
      <div className="space-y-3">
        <h2 className="text-sm font-bold text-[#17182B]">
          {isHi ? 'फोटो समीक्षा मेट्रिक्स' : 'Photograph Review Metrics'}
        </h2>
        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-4">
          {metricCards.map((card, idx) => {
            const Icon = card.icon;
            return (
              <motion.div
                key={card.label}
                initial={{ opacity: 0, y: 12 }}
                animate={{ opacity: 1, y: 0 }}
                transition={{ duration: 0.22, delay: idx * 0.04 }}
                whileHover={{ y: -3 }}
                className="bg-white rounded-[24px] p-5 border border-[#ECEAF6] shadow-[0_10px_30px_rgba(25,26,46,0.04)] flex flex-col justify-between gap-3"
              >
                <div className="flex items-start justify-between gap-2">
                  <span className="text-xs font-semibold text-[#74758A] leading-snug">
                    {card.label}
                  </span>
                  <span className={`w-8 h-8 rounded-full flex items-center justify-center shrink-0 ${card.iconBg}`}>
                    <Icon className="w-4 h-4" />
                  </span>
                </div>
                <div className={`text-3xl font-extrabold tracking-tight ${card.color}`}>
                  {card.value}
                </div>
              </motion.div>
            );
          })}
        </div>
      </div>

      {/* Dark Navy Biometric Security Banner */}
      <div className="bg-[#191A2E] text-white rounded-[24px] p-5 text-xs flex items-center gap-3.5 shadow-[0_16px_40px_rgba(25,26,46,0.14)]">
        <span className="w-9 h-9 rounded-full bg-[#6750E8]/25 text-[#B4A9FF] flex items-center justify-center shrink-0">
          <Hexagon className="w-4 h-4" />
        </span>
        <p className="leading-relaxed text-slate-200">
          {isHi
            ? 'बायोमेट्रिक छवियाँ भूमिका-नियंत्रित हैं, कभी सार्वजनिक नहीं होतीं, और प्रत्येक दृश्य ऑडिट लॉग में दर्ज होता है।'
            : 'Biometric images are role-gated, never public, and every view is written to the audit log. Face embeddings are never displayed. Images are never sent to a general-purpose AI.'}
        </p>
      </div>

      {/* Outcome Distribution Bar */}
      <div className="bg-white rounded-[24px] p-6 border border-[#ECEAF6] shadow-[0_10px_30px_rgba(25,26,46,0.04)] space-y-4">
        <h2 className="text-sm font-bold text-[#17182B]">
          {isHi ? 'परिणाम वितरण' : 'Outcome distribution'}
        </h2>
        <div className="w-full h-3 bg-[#F6F5FB] rounded-full overflow-hidden flex">
          {outcomeCounts.permitted > 0 && (
            <div
              style={{ width: `${outcomeCounts.permittedPct}%` }}
              className="h-full bg-gradient-to-r from-[#6750E8] to-[#8875F5]"
            />
          )}
          {outcomeCounts.denied > 0 && (
            <div
              style={{ width: `${outcomeCounts.deniedPct}%` }}
              className="h-full bg-rose-500"
            />
          )}
          {outcomeCounts.pending > 0 && (
            <div
              style={{ width: `${outcomeCounts.pendingPct}%` }}
              className="h-full bg-amber-400"
            />
          )}
        </div>
        <div className="flex flex-wrap items-center gap-x-6 gap-y-2 text-xs font-medium text-[#74758A]">
          <span className="flex items-center gap-2">
            <span className="w-2.5 h-2.5 rounded-full bg-[#6750E8]" />
            {isHi ? 'अनुमत' : 'Permitted'} · <strong className="text-[#17182B]">{outcomeCounts.permitted}</strong>
          </span>
          <span className="flex items-center gap-2">
            <span className="w-2.5 h-2.5 rounded-full bg-rose-500" />
            {isHi ? 'अस्वीकृत' : 'Denied'} · <strong className="text-[#17182B]">{outcomeCounts.denied}</strong>
          </span>
          <span className="flex items-center gap-2">
            <span className="w-2.5 h-2.5 rounded-full bg-amber-400" />
            {isHi ? 'लंबित' : 'Pending'} · <strong className="text-[#17182B]">{outcomeCounts.pending}</strong>
          </span>
        </div>
      </div>

      {/* 4 Detail Cards in 2x2 Grid */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
        {/* Card 1: Event information */}
        <div className="bg-white rounded-[24px] p-6 border border-[#ECEAF6] shadow-[0_10px_30px_rgba(25,26,46,0.04)] space-y-4">
          <h3 className="text-sm font-bold text-[#17182B]">
            {isHi ? 'इवेंट जानकारी' : 'Event information'}
          </h3>
          <div className="space-y-3 text-xs divide-y divide-[#ECEAF6]">
            <div className="flex items-center justify-between pt-2">
              <span className="text-[#74758A]">{isHi ? 'इवेंट आईडी' : 'Event ID'}</span>
              <span className="font-mono text-[#17182B] font-semibold">
                {latestEvent?.id ? latestEvent.id.slice(0, 12) : '—'}
              </span>
            </div>
            <div className="flex items-center justify-between pt-2">
              <span className="text-[#74758A]">{isHi ? 'समय' : 'Timestamp'}</span>
              <span className="font-mono text-[#17182B]">
                {latestEvent?.timestamp
                  ? new Date(latestEvent.timestamp).toLocaleString(isHi ? 'hi-IN' : 'en-IN')
                  : '—'}
              </span>
            </div>
            <div className="flex items-center justify-between pt-2">
              <span className="text-[#74758A]">{isHi ? 'गेट' : 'Gate'}</span>
              <span className="font-mono text-[#6750E8] font-semibold">
                {latestEvent?.gate_name || latestEvent?.gate_id || '—'}
              </span>
            </div>
            <div className="flex items-center justify-between pt-2">
              <span className="text-[#74758A]">{isHi ? 'गार्ड' : 'Guard'}</span>
              <span className="font-mono text-[#17182B]">
                {latestEvent?.guard_name || latestEvent?.guard_id || '—'}
              </span>
            </div>
            <div className="flex items-center justify-between pt-2">
              <span className="text-[#74758A]">{isHi ? 'व्यक्ति' : 'Subject'}</span>
              <span className="font-semibold text-[#17182B]">
                {latestEvent?.person_name || '—'}
              </span>
            </div>
          </div>
        </div>

        {/* Card 2: Photograph information */}
        <div className="bg-white rounded-[24px] p-6 border border-[#ECEAF6] shadow-[0_10px_30px_rgba(25,26,46,0.04)] space-y-4 flex flex-col justify-between">
          <div>
            <h3 className="text-sm font-bold text-[#17182B] mb-4">
              {isHi ? 'फोटो जानकारी' : 'Photograph information'}
            </h3>
            <div className="space-y-3 text-xs divide-y divide-[#ECEAF6]">
              <div className="flex items-center justify-between pt-2">
                <span className="text-[#74758A]">{isHi ? 'कुल पंजीकृत फोटो' : 'Total registered photos'}</span>
                <span className="font-mono text-[#17182B] font-semibold">{photoMetrics.total}</span>
              </div>
              <div className="flex items-center justify-between pt-2">
                <span className="text-[#74758A]">{isHi ? 'स्वीकृत संदर्भ फोटो' : 'Approved reference photographs'}</span>
                <span className="font-mono text-[#6750E8] font-semibold">{photoMetrics.approved}</span>
              </div>
              <div className="flex items-center justify-between pt-2">
                <span className="text-[#74758A]">{isHi ? 'लंबित समीक्षा' : 'Pending review queue'}</span>
                <span className="font-mono text-amber-600 font-semibold">{photoMetrics.pending}</span>
              </div>
              <div className="flex items-center justify-between pt-2">
                <span className="text-[#74758A]">{isHi ? 'अस्वीकृत' : 'Rejected'}</span>
                <span className="font-mono text-rose-600 font-semibold">{photoMetrics.rejected}</span>
              </div>
            </div>
          </div>
          <p className="text-[11px] text-[#74758A] pt-3 border-t border-[#ECEAF6]">
            {isHi
              ? 'दोनों छवियाँ केवल उचित अनुमति के साथ दिखाई देती हैं।'
              : 'Both images are visible only with the right permission.'}
          </p>
        </div>

        {/* Card 3: Verification results */}
        <div className="bg-white rounded-[24px] p-6 border border-[#ECEAF6] shadow-[0_10px_30px_rgba(25,26,46,0.04)] space-y-4 flex flex-col justify-between">
          <div>
            <h3 className="text-sm font-bold text-[#17182B] mb-4">
              {isHi ? 'सत्यापन परिणाम' : 'Verification results'}
            </h3>
            <div className="space-y-3 text-xs divide-y divide-[#ECEAF6]">
              <div className="flex items-center justify-between pt-2">
                <span className="text-[#74758A]">{isHi ? 'अंतिम परिणाम' : 'Latest outcome'}</span>
                <span className="font-mono text-[#6750E8] font-semibold">
                  {latestEvent?.outcome || '—'}
                </span>
              </div>
              <div className="flex items-center justify-between pt-2">
                <span className="text-[#74758A]">{isHi ? 'मिलान स्कोर' : 'Similarity score'}</span>
                <span className="font-mono text-[#17182B]">
                  {latestEvent?.similarity_score
                    ? `${Math.round(latestEvent.similarity_score * 100)}%`
                    : '—'}
                </span>
              </div>
              <div className="flex items-center justify-between pt-2">
                <span className="text-[#74758A]">{isHi ? 'गार्ड निर्णय' : 'Guard decision'}</span>
                <span className="font-mono text-[#17182B]">
                  {latestEvent?.guard_decision || '—'}
                </span>
              </div>
              <div className="flex items-center justify-between pt-2">
                <span className="text-[#74758A]">{isHi ? 'प्रवेश मूल्यांकन' : 'Authorisation evaluation'}</span>
                <span className="font-mono text-[#17182B]">
                  {latestEvent ? (isHi ? 'सत्यापित पाइपलाइन' : 'Verified Pipeline') : '—'}
                </span>
              </div>
            </div>
          </div>
          <p className="text-[11px] text-[#74758A] pt-3 border-t border-[#ECEAF6]">
            {isHi
              ? 'पहचान मिलान और प्रवेश अनुमति को अलग-अलग रिकॉर्ड किया जाता है।'
              : 'Identity match and entry authorisation are never merged into one result.'}
          </p>
        </div>

        {/* Card 4: Decision history */}
        <div className="bg-white rounded-[24px] p-6 border border-[#ECEAF6] shadow-[0_10px_30px_rgba(25,26,46,0.04)] space-y-4">
          <h3 className="text-sm font-bold text-[#17182B]">
            {isHi ? 'निर्णय इतिहास' : 'Decision history'}
          </h3>
          <div className="space-y-3 text-xs divide-y divide-[#ECEAF6]">
            <div className="flex items-center justify-between pt-2">
              <span className="text-[#74758A]">{isHi ? 'निर्णय' : 'Decision'}</span>
              <span className="font-mono text-[#17182B]">
                {latestEvent?.guard_decision || latestEvent?.outcome || '—'}
              </span>
            </div>
            <div className="flex items-center justify-between pt-2">
              <span className="text-[#74758A]">{isHi ? 'प्रस्तुतकर्ता' : 'Submitted by'}</span>
              <span className="font-mono text-[#17182B]">
                {latestEvent?.guard_name || latestEvent?.guard_id || '—'}
              </span>
            </div>
            <div className="flex items-center justify-between pt-2">
              <span className="text-[#74758A]">{isHi ? 'समय' : 'Timestamp'}</span>
              <span className="font-mono text-[#17182B]">
                {latestEvent?.timestamp
                  ? new Date(latestEvent.timestamp).toLocaleString(isHi ? 'hi-IN' : 'en-IN')
                  : '—'}
              </span>
            </div>
            <div className="flex items-center justify-between pt-2">
              <span className="text-[#74758A]">{isHi ? 'संदर्भ' : 'Person ID'}</span>
              <span className="font-mono text-[#17182B]">
                {latestEvent?.person_id ? latestEvent.person_id.slice(0, 12).toUpperCase() : '—'}
              </span>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
