import { useState } from 'react';
import { ArrowRight, Menu, Play, X } from 'lucide-react';
import { MotionConfig, motion } from 'motion/react';
import { Link, useNavigate } from 'react-router-dom';
import heroHighwayImg from '../../../src/assets/images/hero_truck_mountain_highway_1796988654271.jpg';
import terminalYardImg from '../../../src/assets/images/terminal_freight_yard_1796988652541.jpg';
import nightNetworkGlobeImg from '../../../src/assets/images/night_network_globe_1796988654939.jpg';
import corridorSnowyImg from '../../../src/assets/images/corridor_snowy_mountains_1796988656491.jpg';
import logisticsBayImg from '../../../src/assets/images/logistics_terminal_bay_1796988657349.jpg';
import corridorPacificImg from '../../../src/assets/images/corridor_pacific_bridge_1796988657947.jpg';
import { APP_CONFIG } from '../config/appConfig';
import type { SamplingIntervalMiles } from '../types/api';
import { getDefaultDepartureDateTime } from '../utils/formatters';

interface CorridorShowcaseItem {
  id: string;
  title: string;
  routeLabel: string;
  origin: string;
  destination: string;
  loadWeightLbs: number;
  intervalMiles: SamplingIntervalMiles;
  image: string;
  imageAlt: string;
}

const FEATURED_CORRIDORS: readonly CorridorShowcaseItem[] = [
  {
    id: 'midwest-i94',
    title: 'Midwest I-94',
    routeLabel: 'Chicago, IL · Detroit, MI',
    origin: 'Chicago, IL',
    destination: 'Detroit, MI',
    loadWeightLbs: 42000,
    intervalMiles: 25,
    image: heroHighwayImg,
    imageAlt: 'Commercial semi-truck crossing an elevated dawn highway bridge',
  },
  {
    id: 'rocky-mountain-i80',
    title: 'Rocky Mountain I-80',
    routeLabel: 'Denver, CO · Salt Lake City, UT',
    origin: 'Denver, CO',
    destination: 'Salt Lake City, UT',
    loadWeightLbs: 44000,
    intervalMiles: 25,
    image: corridorSnowyImg,
    imageAlt: 'Freight tractor-trailer navigating a snow-dusted mountain interstate pass at dusk',
  },
  {
    id: 'great-lakes-intermodal',
    title: 'Great Lakes Freight',
    routeLabel: 'Indianapolis, IN · Columbus, OH',
    origin: 'Indianapolis, IN',
    destination: 'Columbus, OH',
    loadWeightLbs: 36000,
    intervalMiles: 25,
    image: terminalYardImg,
    imageAlt: 'Intermodal shipping yard bathed in golden sunrise light with semi-truck',
  },
  {
    id: 'pacific-northwest-i90',
    title: 'Pacific Northwest I-90',
    routeLabel: 'Seattle, WA · Spokane, WA',
    origin: 'Seattle, WA',
    destination: 'Spokane, WA',
    loadWeightLbs: 38000,
    intervalMiles: 25,
    image: corridorPacificImg,
    imageAlt: 'Cable-stayed highway bridge spanning a misty river valley at twilight',
  },
];

const PLATFORM_CAPABILITIES = [
  {
    title: 'Multi-Route Alternatives',
    detail: 'Evaluates up to 3 real GeoJSON highway corridors with zero fabricated detours.',
  },
  {
    title: 'ETA-Aligned Forecasts',
    detail: 'Samples wind, rain, snow, and temperature at each 10, 25, or 50 mile arrival time.',
  },
  {
    title: 'Load-Weight Wind Rules',
    detail: 'Automatically escalates crosswind risk for trailers above 30,000 lb and 40,000 lb.',
  },
  {
    title: '0–48h Corridor Heatmap',
    detail: 'Scrubs hourly weather risk across the trip corridor to spot safer departure windows.',
  },
] as const;

export function LandingPage() {
  const navigate = useNavigate();
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);

  const launchCorridor = (
    origin: string,
    destination: string,
    loadWeightLbs = 42000,
    intervalMiles: SamplingIntervalMiles = 25,
  ) => {
    const dt = getDefaultDepartureDateTime();
    const departureIso = new Date(`${dt.date}T${dt.time}`).toISOString();
    navigate('/dashboard', {
      state: {
        quickTrip: {
          origin,
          destination,
          departure_time: departureIso,
          load_weight_lbs: loadWeightLbs,
          checkpoint_interval_miles: intervalMiles,
        },
      },
    });
  };

  const launchStormDemo = () => {
    navigate('/dashboard', {
      state: { launchDemoId: 'rocky_mountain_storm' },
    });
  };

  return (
    <MotionConfig reducedMotion="user">
      <div className="min-h-screen bg-slate-50 text-navy-900 overflow-x-hidden">
        {/* ================================================================
            BAND 1: CINEMATIC FULL-BLEED ATMOSPHERIC HERO
           ================================================================ */}
        <section className="relative min-h-[700px] lg:min-h-[820px] flex flex-col justify-between bg-navy-950 overflow-hidden">
          {/* Background Photography + Measured Contrast Scrims */}
          <div className="absolute inset-0 bg-gradient-to-br from-slate-200 via-slate-400 to-navy-950">
            <img
              src={heroHighwayImg}
              alt="Commercial semi-truck traveling along a coastal mountain highway bridge at dawn"
              referrerPolicy="no-referrer"
              className="w-full h-full object-cover object-center"
            />
            {/* Top scrim for clean white nav bar contrast */}
            <div
              className="absolute inset-x-0 top-0 h-32 bg-gradient-to-b from-navy-950/75 via-navy-950/35 to-transparent"
              aria-hidden="true"
            />
            {/* Airy upper-left mist lift so dark editorial display headline reads cleanly */}
            <div
              className="absolute inset-0 bg-gradient-to-r from-slate-100/82 via-slate-100/42 to-transparent lg:w-[62%]"
              aria-hidden="true"
            />
            {/* Bottom vignette so lower-left play CTA stays legible on photography */}
            <div
              className="absolute inset-x-0 bottom-0 h-44 bg-gradient-to-t from-navy-950/80 via-navy-950/30 to-transparent"
              aria-hidden="true"
            />
          </div>

          {/* Strict 3-Zone Top Navigation Bar */}
          <header className="relative z-20 w-full max-w-[1380px] mx-auto px-5 sm:px-8 lg:px-12 h-20 flex items-center justify-between gap-8">
            {/* Zone 1: Brand wordmark (single line, no attached descriptor) */}
            <Link
              to="/"
              className="inline-flex items-center gap-2.5 text-white whitespace-nowrap shrink-0 focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-teal-400 rounded-lg"
            >
              <span className="w-8 h-8 rounded-lg bg-white p-1 flex items-center justify-center shrink-0">
                <img
                  src={APP_CONFIG.logoUrl}
                  alt="RouteWise"
                  className="w-full h-full object-contain"
                />
              </span>
              <span className="font-display text-lg font-bold tracking-tight">
                {APP_CONFIG.appName}
              </span>
            </Link>

            {/* Zone 2: 4 concise single-line nav links */}
            <nav
              aria-label="Primary navigation"
              className="hidden md:flex items-center gap-7 text-sm font-medium text-white/90"
            >
              <a
                href="#corridors"
                className="hover:text-white transition-colors whitespace-nowrap shrink-0"
              >
                Corridors
              </a>
              <a
                href="#capabilities"
                className="hover:text-white transition-colors whitespace-nowrap shrink-0"
              >
                Capabilities
              </a>
              <Link
                to="/risk-rules"
                className="hover:text-white transition-colors whitespace-nowrap shrink-0"
              >
                Risk Rules
              </Link>
              <Link
                to="/dashboard"
                className="hover:text-white transition-colors whitespace-nowrap shrink-0"
              >
                Dashboard
              </Link>
            </nav>

            {/* Zone 3: 1 primary CTA button */}
            <div className="flex items-center gap-3 shrink-0">
              <Link
                to="/dashboard"
                className="hidden sm:inline-flex items-center gap-2 px-5 py-2.5 text-sm font-medium text-white border border-white/45 bg-navy-950/35 backdrop-blur-md rounded-full hover:bg-white hover:text-navy-950 transition-colors whitespace-nowrap shrink-0"
              >
                <span>Open Planner</span>
                <ArrowRight className="w-4 h-4" />
              </Link>

              <button
                type="button"
                aria-label={mobileMenuOpen ? 'Close menu' : 'Open menu'}
                onClick={() => setMobileMenuOpen((prev) => !prev)}
                className="md:hidden inline-flex items-center justify-center w-11 h-11 rounded-lg bg-navy-950/50 text-white border border-white/25 backdrop-blur-md"
              >
                {mobileMenuOpen ? <X className="w-5 h-5" /> : <Menu className="w-5 h-5" />}
              </button>
            </div>
          </header>

          {/* Mobile Drawer Dropdown */}
          {mobileMenuOpen && (
            <div className="relative z-30 md:hidden mx-5 mb-4 rounded-xl bg-navy-950/95 backdrop-blur-lg border border-white/15 p-4 text-white space-y-2">
              <a
                href="#corridors"
                onClick={() => setMobileMenuOpen(false)}
                className="block px-3 py-2.5 rounded-lg text-sm font-medium hover:bg-white/10"
              >
                Corridors
              </a>
              <a
                href="#capabilities"
                onClick={() => setMobileMenuOpen(false)}
                className="block px-3 py-2.5 rounded-lg text-sm font-medium hover:bg-white/10"
              >
                Capabilities
              </a>
              <Link
                to="/risk-rules"
                onClick={() => setMobileMenuOpen(false)}
                className="block px-3 py-2.5 rounded-lg text-sm font-medium hover:bg-white/10"
              >
                Risk Rules
              </Link>
              <Link
                to="/dashboard"
                onClick={() => setMobileMenuOpen(false)}
                className="block px-3 py-2.5 rounded-lg text-sm font-semibold bg-teal-600 text-white text-center mt-2"
              >
                Open Route Planner
              </Link>
            </div>
          )}

          {/* Hero Main Grid: Layered Editorial Headline Left + Frosted Corridor Telemetry Rail Right */}
          <div className="relative z-10 flex-1 w-full max-w-[1380px] mx-auto px-5 sm:px-8 lg:px-12 pt-8 pb-12 lg:py-12 flex flex-col lg:flex-row lg:items-center justify-between gap-10">
            {/* Left Editorial Block */}
            <motion.div
              initial={{ opacity: 0, y: 12 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.45, ease: [0.16, 1, 0.3, 1] }}
              className="flex flex-col justify-between gap-10 lg:min-h-[540px] max-w-2xl"
            >
              <div className="space-y-5">
                <h1 className="font-display text-[clamp(2.6rem,5.4vw,4.6rem)] leading-[0.98] tracking-tight">
                  <span className="block font-light text-slate-600">Smarter routes</span>
                  <span className="flex items-center gap-5 font-light text-slate-700">
                    <span>build safer</span>
                    <span
                      className="hidden sm:inline-block h-px w-24 lg:w-36 bg-navy-900/35 shrink-0"
                      aria-hidden="true"
                    />
                  </span>
                  <span className="block font-bold text-navy-950 mt-0.5">journeys</span>
                </h1>

                <p className="text-sm sm:text-base text-navy-900/90 max-w-sm leading-relaxed font-medium">
                  {APP_CONFIG.appSubtitle}
                </p>

                <div className="pt-1 flex flex-wrap items-center gap-3">
                  <Link
                    to="/dashboard"
                    className="inline-flex items-center gap-2 px-5 py-2.5 text-sm font-semibold text-white bg-navy-950 rounded-lg hover:bg-navy-800 transition-colors whitespace-nowrap"
                  >
                    <span>Plan a Freight Route</span>
                    <ArrowRight className="w-4 h-4" />
                  </Link>
                  <Link
                    to="/risk-rules"
                    className="inline-flex items-center gap-1.5 px-4 py-2.5 text-sm font-medium text-navy-950 bg-white/80 backdrop-blur-sm border border-navy-950/15 rounded-lg hover:bg-white transition-colors whitespace-nowrap"
                  >
                    <span>View Risk Thresholds</span>
                  </Link>
                </div>
              </div>

              {/* Lower-left circular interactive demo trigger (echoing the reference's circular glass play button) */}
              <div className="pt-4">
                <button
                  type="button"
                  onClick={launchStormDemo}
                  className="group inline-flex items-center gap-4 text-left focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-teal-400 rounded-full"
                >
                  <span className="w-14 h-14 rounded-full border border-white/65 bg-navy-950/40 backdrop-blur-md flex items-center justify-center text-white group-hover:bg-teal-600 group-hover:border-teal-400 transition-colors shrink-0">
                    <Play className="w-5 h-5 fill-current ml-0.5" />
                  </span>
                  <span className="text-sm text-white/95 leading-snug">
                    <span className="block font-semibold">Launch Storm Demo</span>
                    <span className="block text-xs text-slate-200/85">
                      Interactive 3-route 48h heatmap preview
                    </span>
                  </span>
                </button>
              </div>
            </motion.div>

            {/* Right Frosted-Glass Live Corridor Card (Echoing the reference's vertical route card) */}
            <motion.div
              initial={{ opacity: 0, y: 14 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.5, delay: 0.08, ease: [0.16, 1, 0.3, 1] }}
              className="lg:self-center w-full max-w-[280px] rounded-2xl bg-navy-950/65 backdrop-blur-xl border border-white/15 p-5 text-white shadow-2xl"
            >
              <p className="text-center text-xs font-medium tracking-wide text-slate-300">
                North America Corridor
              </p>

              {/* Stylized Vector Route Arc */}
              <div className="my-4 relative h-28 rounded-xl bg-navy-900/50 border border-white/10 overflow-hidden flex items-center justify-center px-3">
                <svg
                  viewBox="0 0 220 96"
                  className="w-full h-full"
                  aria-label="Stylized interstate freight corridor from Chicago to Denver"
                >
                  <defs>
                    <linearGradient id="routeArcGrad" x1="0%" y1="0%" x2="100%" y2="0%">
                      <stop offset="0%" stopColor="#14B8A6" />
                      <stop offset="55%" stopColor="#F59E0B" />
                      <stop offset="100%" stopColor="#38BDF8" />
                    </linearGradient>
                  </defs>
                  {/* Subtle continent grid lines */}
                  <path
                    d="M12 24 H208 M12 48 H208 M12 72 H208 M60 10 V86 M110 10 V86 M160 10 V86"
                    stroke="rgba(255,255,255,0.07)"
                    strokeWidth="1"
                  />
                  {/* Alternative route faint arc */}
                  <path
                    d="M28 66 Q105 80 192 34"
                    fill="none"
                    stroke="rgba(148,163,184,0.35)"
                    strokeWidth="1.5"
                    strokeDasharray="4 4"
                  />
                  {/* Primary recommended corridor curve */}
                  <path
                    d="M28 66 Q98 20 192 34"
                    fill="none"
                    stroke="url(#routeArcGrad)"
                    strokeWidth="2.5"
                    strokeLinecap="round"
                  />
                  {/* Checkpoints along corridor */}
                  <circle cx="28" cy="66" r="4.5" fill="#14B8A6" stroke="#FFFFFF" strokeWidth="1.5" />
                  <circle cx="84" cy="39" r="3" fill="#F59E0B" />
                  <circle cx="138" cy="31" r="3" fill="#14B8A6" />
                  <circle cx="192" cy="34" r="4.5" fill="#38BDF8" stroke="#FFFFFF" strokeWidth="1.5" />
                </svg>
              </div>

              {/* Coordinate Readouts */}
              <div className="space-y-3 text-left">
                <div className="border-b border-white/10 pb-2.5">
                  <p className="text-sm font-semibold text-white">Chicago, IL</p>
                  <p className="font-mono text-[11px] text-slate-300 tabular-nums mt-0.5">
                    41.8781, -87.6298
                  </p>
                </div>
                <div className="pb-1">
                  <p className="text-sm font-semibold text-white">Denver, CO</p>
                  <p className="font-mono text-[11px] text-slate-300 tabular-nums mt-0.5">
                    39.7392, -104.9903
                  </p>
                </div>
              </div>

              {/* Corridor Preview Thumbnail */}
              <div className="my-3.5 h-20 rounded-lg overflow-hidden border border-white/15 bg-navy-900">
                <img
                  src={corridorSnowyImg}
                  alt="Rocky Mountain highway pass preview"
                  referrerPolicy="no-referrer"
                  className="w-full h-full object-cover"
                />
              </div>

              {/* Quantitative Route Metric */}
              <div className="space-y-1">
                <p className="font-display text-2xl font-bold tracking-tight tabular-nums text-white">
                  1,004 mi
                </p>
                <p className="text-xs text-slate-300 leading-relaxed">
                  48-hour ETA forecast window · 25 mi checkpoints
                </p>
              </div>

              <button
                type="button"
                onClick={() => launchCorridor('Chicago, IL', 'Denver, CO', 42000, 50)}
                className="mt-4 w-full inline-flex items-center justify-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-navy-950 bg-white rounded-lg hover:bg-teal-50 transition-colors whitespace-nowrap"
              >
                <span>Analyze This Corridor</span>
                <ArrowRight className="w-3.5 h-3.5" />
              </button>
            </motion.div>
          </div>
        </section>

        {/* ================================================================
            BAND 2: ARCHITECTURAL DIAGONAL SPLIT (LIGHT PANEL + FREIGHT YARD)
           ================================================================ */}
        <section className="relative bg-[#F3F4F6] overflow-hidden border-y border-slate-200/80">
          <div className="relative max-w-[1440px] mx-auto grid grid-cols-1 lg:grid-cols-12 items-stretch">
            {/* Left Off-White Architectural Content Panel with Angled Chevron Edge on Desktop */}
            <div className="relative z-10 lg:col-span-7 bg-[#F3F4F6] px-6 sm:px-10 lg:px-14 py-14 lg:py-20 lg:[clip-path:polygon(0_0,88%_0,100%_50%,88%_100%,0_100%)] lg:-mr-20">
              <p className="text-xs font-medium tracking-wide text-slate-500">
                Beyond standard navigation
              </p>

              <div className="mt-5 grid grid-cols-1 sm:grid-cols-12 gap-8 items-center">
                <div className="sm:col-span-6">
                  <h2 className="font-display text-3xl sm:text-4xl lg:text-[2.75rem] font-semibold tracking-tight leading-[1.06] text-navy-950">
                    Connecting fleets
                    <span className="block">to safer</span>
                    <span className="block font-normal text-slate-500">corridors</span>
                  </h2>
                </div>

                <div className="sm:col-span-6 sm:border-l sm:border-slate-300/80 sm:pl-7 space-y-5">
                  <p className="text-sm sm:text-[15px] text-slate-600 leading-relaxed">
                    RouteWise evaluates up to three highway alternatives against progressive arrival-time forecasts and trailer load-weight wind rules—preventing severe weather surprises mid-haul.
                  </p>
                  <Link
                    to="/risk-rules"
                    className="group inline-flex items-center gap-3 text-sm font-semibold text-navy-950 hover:text-teal-700 transition-colors"
                  >
                    <span>Inspect Risk Rules</span>
                    <span className="w-8 h-8 rounded-full border border-navy-950/25 flex items-center justify-center group-hover:border-teal-700 group-hover:bg-teal-700 group-hover:text-white transition-colors">
                      <ArrowRight className="w-3.5 h-3.5" />
                    </span>
                  </Link>
                </div>
              </div>
            </div>

            {/* Right Golden-Hour Freight Yard Photography */}
            <div className="lg:col-span-5 relative min-h-[280px] lg:min-h-[380px] bg-navy-900">
              <img
                src={terminalYardImg}
                alt="Golden hour commercial freight terminal yard with shipping containers and semi-truck"
                referrerPolicy="no-referrer"
                className="w-full h-full object-cover object-center"
              />
              <div
                className="hidden lg:block absolute inset-y-0 left-0 w-24 bg-gradient-to-r from-[#F3F4F6]/35 to-transparent pointer-events-none"
                aria-hidden="true"
              />
            </div>
          </div>
        </section>

        {/* ================================================================
            BAND 3: DEEP NAVY NIGHT-CORRIDOR NETWORK & 4 CORRIDOR CARDS
           ================================================================ */}
        <section
          id="corridors"
          className="relative bg-navy-950 text-white py-20 lg:py-24 overflow-hidden"
        >
          {/* Night Network Globe Backdrop on Top-Right */}
          <div
            className="absolute inset-y-0 right-0 w-full lg:w-[72%] pointer-events-none select-none"
            aria-hidden="true"
          >
            <img
              src={nightNetworkGlobeImg}
              alt=""
              referrerPolicy="no-referrer"
              className="w-full h-full object-cover object-center opacity-75"
            />
            <div className="absolute inset-0 bg-gradient-to-r from-navy-950 via-navy-950/75 to-navy-950/20" />
            <div className="absolute inset-0 bg-gradient-to-t from-navy-950 via-transparent to-navy-950/60" />
          </div>

          <div className="relative z-10 max-w-[1380px] mx-auto px-5 sm:px-8 lg:px-12">
            <div className="max-w-lg space-y-3">
              <p className="text-xs font-medium tracking-wide text-teal-400">
                Freight Corridors
              </p>
              <h2 className="font-display text-3xl sm:text-5xl tracking-tight leading-[1.06]">
                <span className="block font-light text-slate-200">Intelligence across</span>
                <span className="block font-bold text-white">every major</span>
                <span className="block font-light text-slate-300">highway</span>
              </h2>
              <p className="text-sm text-slate-300 leading-relaxed pt-1">
                Select any live freight lane below to immediately generate alternative routes, checkpoint ETAs, and a 48-hour corridor heatmap.
              </p>
            </div>

            {/* 4 Photographic Corridor Cards (matching reference 4-card dark strip) */}
            <div className="mt-12 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
              {FEATURED_CORRIDORS.map((corridor) => (
                <button
                  key={corridor.id}
                  type="button"
                  onClick={() =>
                    launchCorridor(
                      corridor.origin,
                      corridor.destination,
                      corridor.loadWeightLbs,
                      corridor.intervalMiles,
                    )
                  }
                  className="group relative aspect-[4/3] rounded-xl overflow-hidden border border-white/15 bg-navy-900 text-left focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-teal-400"
                >
                  <img
                    src={corridor.image}
                    alt={corridor.imageAlt}
                    referrerPolicy="no-referrer"
                    className="w-full h-full object-cover object-center transition-transform duration-300 ease-out group-hover:scale-105"
                  />
                  <div
                    className="absolute inset-0 bg-gradient-to-t from-navy-950/90 via-navy-950/35 to-transparent"
                    aria-hidden="true"
                  />
                  <div className="absolute inset-x-0 bottom-0 p-4 flex items-end justify-between gap-3">
                    <div className="min-w-0">
                      <p className="font-display text-base font-semibold text-white truncate">
                        {corridor.title}
                      </p>
                      <p className="text-xs text-slate-300 truncate mt-0.5">
                        {corridor.routeLabel}
                      </p>
                    </div>
                    <span className="w-8 h-8 rounded-full border border-white/40 bg-navy-950/40 backdrop-blur-sm flex items-center justify-center text-white shrink-0 group-hover:bg-teal-600 group-hover:border-teal-400 transition-colors">
                      <ArrowRight className="w-3.5 h-3.5" />
                    </span>
                  </div>
                </button>
              ))}
            </div>
          </div>
        </section>

        {/* ================================================================
            BAND 4: SUNLIT LOGISTICS BAY & 4-COLUMN CAPABILITY STRIP
           ================================================================ */}
        <section
          id="capabilities"
          className="relative min-h-[560px] lg:min-h-[640px] flex flex-col justify-between bg-slate-100 overflow-hidden"
        >
          {/* Full-Bleed Sunlit Freight Terminal Backdrop */}
          <div className="absolute inset-0 bg-slate-200">
            <img
              src={logisticsBayImg}
              alt="Sunlit modern freight distribution bay with parked commercial semi-truck"
              referrerPolicy="no-referrer"
              className="w-full h-full object-cover object-center"
            />
            {/* Clean bright diagonal-inspired left atmospheric wash matching reference */}
            <div
              className="absolute inset-0 bg-gradient-to-r from-white/95 via-white/75 to-transparent lg:w-[68%]"
              aria-hidden="true"
            />
            <div
              className="absolute inset-x-0 top-0 h-24 bg-gradient-to-b from-white/80 to-transparent"
              aria-hidden="true"
            />
          </div>

          {/* Upper-Left Headline Block */}
          <div className="relative z-10 w-full max-w-[1380px] mx-auto px-5 sm:px-8 lg:px-12 pt-16 pb-12 lg:pt-20">
            <div className="max-w-md space-y-4">
              <p className="text-xs font-medium tracking-wide text-slate-500">
                {APP_CONFIG.appCategory}
              </p>
              <h2 className="font-display text-3xl sm:text-5xl font-semibold tracking-tight leading-[1.06] text-navy-950">
                Routing built
                <span className="block">for commercial</span>
                <span className="block font-normal text-slate-600">freight</span>
              </h2>
              <p className="text-sm sm:text-base text-slate-700 leading-relaxed">
                Deterministic Spotter weather risk thresholds combined with real highway geometries so dispatchers pick the safest corridor in seconds.
              </p>
              <div className="pt-2">
                <Link
                  to="/dashboard"
                  className="inline-flex items-center gap-2 px-5 py-2.5 text-sm font-semibold text-white bg-teal-700 rounded-lg hover:bg-teal-600 transition-colors whitespace-nowrap"
                >
                  <span>Launch RouteWise Dashboard</span>
                  <ArrowRight className="w-4 h-4" />
                </Link>
              </div>
            </div>
          </div>

          {/* Bottom 4-Column Slash-Separated Capability Strip (echoing the reference footer bar) */}
          <div className="relative z-10 w-full bg-white/88 backdrop-blur-md border-t border-slate-200/90">
            <div className="max-w-[1380px] mx-auto px-5 sm:px-8 lg:px-12 py-7 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-6">
              {PLATFORM_CAPABILITIES.map((cap, idx) => (
                <div
                  key={cap.title}
                  className={`space-y-1.5 ${
                    idx > 0 ? 'lg:border-l lg:border-slate-300/75 lg:pl-6' : ''
                  }`}
                >
                  <p className="font-display text-sm font-semibold text-navy-950">{cap.title}</p>
                  <p className="text-xs text-slate-600 leading-relaxed">{cap.detail}</p>
                </div>
              ))}
            </div>
          </div>
        </section>

        {/* ================================================================
            QUIET FOOTER
           ================================================================ */}
        <footer className="bg-navy-950 text-slate-300 border-t border-navy-800">
          <div className="max-w-[1380px] mx-auto px-5 sm:px-8 lg:px-12 py-8 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-6">
            <div className="flex items-center gap-3">
              <div className="w-9 h-9 rounded-lg bg-white p-1 flex items-center justify-center shrink-0">
                <img
                  src={APP_CONFIG.logoUrl}
                  alt="RouteWise logo"
                  className="w-full h-full object-contain"
                />
              </div>
              <div>
                <p className="font-display text-sm font-bold text-white">
                  {APP_CONFIG.appName} ·{' '}
                  <span className="font-normal text-teal-400">{APP_CONFIG.appTagline}</span>
                </p>
                <p className="text-xs text-slate-400">{APP_CONFIG.appCategory}</p>
              </div>
            </div>

            <nav aria-label="Footer navigation" className="flex flex-wrap items-center gap-6 text-xs font-medium text-slate-300">
              <Link to="/dashboard" className="hover:text-white transition-colors whitespace-nowrap">
                Route Dashboard
              </Link>
              <Link to="/monitor" className="hover:text-white transition-colors whitespace-nowrap">
                Live Monitor
              </Link>
              <Link to="/risk-rules" className="hover:text-white transition-colors whitespace-nowrap">
                Risk &amp; Load Rules
              </Link>
              <Link to="/trips" className="hover:text-white transition-colors whitespace-nowrap">
                Recent Trips
              </Link>
            </nav>
          </div>
        </footer>
      </div>
    </MotionConfig>
  );
}
