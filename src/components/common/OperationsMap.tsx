import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  APIProvider,
  AdvancedMarker,
  APILoadingStatus,
  ColorScheme,
  InfoWindow,
  Map as GoogleMap,
  Pin,
  useAdvancedMarkerRef,
  useApiLoadingStatus,
  useMap,
} from '@vis.gl/react-google-maps';
import {
  Crosshair,
  Layers,
  LocateFixed,
  MapPin,
  Navigation,
  Radio,
  Shield,
} from 'lucide-react';
import { useTheme } from '../../context/ThemeContext';
import type { GuardRecord, LocationRecord } from '../../types/guardops';
import {
  DEFAULT_OPERATIONS_ZOOM,
  GHANA_BOUNDS,
  GHANA_DEFAULT_CENTER,
  MAX_FIT_ZOOM,
  MIN_OPERATIONAL_ZOOM,
  MAX_OPERATIONAL_ZOOM,
  clampOperationalZoom,
  isWithinGhanaBounds,
  resolveInitialMapViewport,
} from '../../utils/operations';

const GMP_ATTRIBUTION_IDS = ['gmp_mcp_codeassist_v1_aistudio'];

const GHANA_MAP_RESTRICTION = {
  latLngBounds: GHANA_BOUNDS,
  strictBounds: true,
};

type GoogleMapTypeId = 'roadmap' | 'satellite' | 'hybrid' | 'terrain';

interface OperationsMapProps {
  guards: GuardRecord[];
  locations?: LocationRecord[];
  selectedGuardId?: string | null;
  sosGuardIds?: string[];
  onSelectGuard?: (guard: GuardRecord) => void;
  onUpdateLocationCoords?: (
    locationId: string,
    coords: { latitude: number; longitude: number },
  ) => Promise<void> | void;
  realtimeConnected?: boolean;
  heightClass?: string;
  showLegend?: boolean;
  gestureHandling?: 'greedy' | 'cooperative';
}

function isFiniteCoord(v: unknown, min: number, max: number): v is number {
  return typeof v === 'number' && Number.isFinite(v) && v >= min && v <= max;
}

function getCoords(lat: unknown, lng: unknown): { lat: number; lng: number } | null {
  if (!isFiniteCoord(lat, -90, 90) || !isFiniteCoord(lng, -180, 180)) {
    return null;
  }
  return { lat, lng };
}

function isWithinGhana(coords: { lat: number; lng: number } | null): coords is { lat: number; lng: number } {
  return isWithinGhanaBounds(coords);
}

interface ViewportControllerProps {
  pointsKey: string;
  points: Array<{ lat: number; lng: number }>;
  selectedCoordKey: string;
  selectedCoord: { lat: number; lng: number } | null;
  fitTrigger: number;
  panTarget: { lat: number; lng: number; zoom?: number; seq: number } | null;
}

function MapViewportController({
  pointsKey,
  points,
  selectedCoordKey,
  selectedCoord,
  fitTrigger,
  panTarget,
}: ViewportControllerProps) {
  const map = useMap();
  const hasAutoFittedRef = useRef(false);
  const pointsRef = useRef(points);
  pointsRef.current = points;
  const selectedRef = useRef(selectedCoord);
  selectedRef.current = selectedCoord;

  useEffect(() => {
    if (!map) return;
    const pts = pointsRef.current;

    if (pts.length === 0) {
      if (fitTrigger > 0) {
        map.panTo(GHANA_DEFAULT_CENTER);
        map.setZoom(DEFAULT_OPERATIONS_ZOOM);
      }
      return;
    }

    if (!hasAutoFittedRef.current || fitTrigger > 0) {
      hasAutoFittedRef.current = true;
      if (pts.length === 1) {
        map.panTo(pts[0]);
        map.setZoom(DEFAULT_OPERATIONS_ZOOM);
      } else {
        let north = -90;
        let south = 90;
        let east = -180;
        let west = 180;
        for (const pt of pts) {
          if (pt.lat > north) north = pt.lat;
          if (pt.lat < south) south = pt.lat;
          if (pt.lng > east) east = pt.lng;
          if (pt.lng < west) west = pt.lng;
        }
        map.fitBounds({ north, south, east, west }, 56);
        const listener = map.addListener('idle', () => {
          listener.remove();
          const currentZoom = map.getZoom();
          const clamped = clampOperationalZoom(currentZoom, MAX_FIT_ZOOM);
          if (currentZoom !== clamped) {
            map.setZoom(clamped);
          }
        });
        return () => {
          listener.remove();
        };
      }
    }
  }, [map, pointsKey, fitTrigger]);

  useEffect(() => {
    if (!map || !selectedCoordKey || !selectedRef.current) return;
    if (!isWithinGhana(selectedRef.current)) return;
    map.panTo(selectedRef.current);
    const currentZoom = map.getZoom() ?? MIN_OPERATIONAL_ZOOM;
    if (currentZoom < DEFAULT_OPERATIONS_ZOOM) {
      map.setZoom(DEFAULT_OPERATIONS_ZOOM);
    }
  }, [map, selectedCoordKey]);

  useEffect(() => {
    if (!map || !panTarget) return;
    map.panTo({ lat: panTarget.lat, lng: panTarget.lng });
    if (panTarget.zoom) {
      map.setZoom(clampOperationalZoom(panTarget.zoom));
    }
  }, [map, panTarget]);

  return null;
}

function GuardMarkerItem({
  guard,
  isSelected,
  isSos,
  isInfoOpen,
  onSelect,
  onCloseInfo,
}: {
  guard: GuardRecord;
  isSelected: boolean;
  isSos: boolean;
  isInfoOpen: boolean;
  onSelect: () => void;
  onCloseInfo: () => void;
}) {
  const [markerRef, marker] = useAdvancedMarkerRef();
  const rawCoords = getCoords(guard.latitude, guard.longitude);
  const coords = isWithinGhana(rawCoords) ? rawCoords : null;
  if (!coords) return null;

  const isLiveDevice = guard.gpsSource === 'device' && guard.trackingState === 'On Duty';
  const pinColor = isSos
    ? 'bg-red-600 border-white'
    : guard.trackingState === 'On Duty'
      ? 'bg-[#10A878] border-white'
      : guard.trackingState === 'Location Stale'
        ? 'bg-amber-500 border-white'
        : 'bg-slate-500 border-white';

  const baseZ = Math.max(1, Math.round((90 - coords.lat) * 10));

  return (
    <>
      <AdvancedMarker
        ref={markerRef}
        position={coords}
        onClick={onSelect}
        title={isSos ? `SOS PANIC: ${guard.name} · ${guard.locationName}` : `${guard.name} · ${guard.locationName}`}
        zIndex={isSos ? 5000 : isSelected ? 2000 : baseZ}
      >
        <div className="relative flex flex-col items-center cursor-pointer group">
          {isSos && (
            <>
              <span className="mb-1 px-1.5 py-0.5 rounded bg-red-600 text-white text-[9px] font-black uppercase tracking-wider shadow-lg animate-pulse border border-white/80">
                SOS PANIC
              </span>
              <span className="absolute top-4 -inset-2 rounded-full bg-red-600/45 animate-ping pointer-events-none" />
            </>
          )}
          {!isSos && isLiveDevice && (
            <span className="absolute -inset-1.5 rounded-full bg-[#10A878]/35 animate-ping pointer-events-none" />
          )}
          {isSelected && isSos && (
            <span className="absolute -inset-2 rounded-full ring-4 pointer-events-none ring-red-400/80" />
          )}
          <div
            className={`relative flex items-center justify-center w-9 h-9 rounded-full border-2 shadow-lg transition-transform duration-150 ${pinColor} ${
              isSelected || isSos ? 'scale-115' : 'group-hover:scale-110'
            }`}
          >
            {guard.avatar ? (
              <img
                src={guard.avatar}
                alt={guard.name}
                referrerPolicy="no-referrer"
                className="w-full h-full rounded-full object-cover"
              />
            ) : (
              <Shield className="w-4 h-4 text-white" />
            )}
            <span
              className={`absolute -bottom-0.5 -right-0.5 w-3 h-3 rounded-full border-2 border-white ${
                isSos
                  ? 'bg-red-500 animate-pulse'
                  : isLiveDevice || guard.status === 'On Duty'
                    ? 'bg-[#10A878]'
                    : guard.trackingState === 'Location Stale'
                      ? 'bg-amber-400'
                      : 'bg-slate-400'
              }`}
            />
          </div>
          <span
            className={`mt-1 px-2 py-0.5 rounded-md text-white text-[10px] font-bold whitespace-nowrap shadow-md border ${
              isSos
                ? 'bg-red-700 border-red-300'
                : 'bg-[#10213D]/90 border-white/15'
            }`}
          >
            {guard.name.split(' ')[0]}
          </span>
        </div>
      </AdvancedMarker>

      {isInfoOpen && marker && (
        <InfoWindow anchor={marker} maxWidth={260} onCloseClick={onCloseInfo}>
          <div className="p-1 text-slate-900 space-y-1.5 min-w-[190px]">
            {isSos && (
              <div className="px-2 py-1 rounded bg-red-600 text-white text-[10px] font-extrabold uppercase tracking-wider">
                Active SOS Panic Alert
              </div>
            )}
            <div className="flex items-center justify-between gap-2">
              <p className="text-xs font-bold text-[#10213D]">{guard.name}</p>
              <span
                className={`px-1.5 py-0.5 rounded text-[10px] font-bold ${
                  isSos
                    ? 'bg-red-100 text-red-700'
                    : 'bg-emerald-100 text-emerald-800'
                }`}
              >
                {isSos ? 'SOS EMERGENCY' : guard.gpsSource === 'device' ? 'Live GPS' : guard.trackingState}
              </span>
            </div>
            <p className="text-[11px] text-slate-600 font-medium">
              {guard.locationName} · {guard.postName}
            </p>
            <div className="text-[10px] text-slate-500 space-y-0.5 pt-1 border-t border-slate-200">
              <p>Supervisor: {guard.supervisorName}</p>
              <p>
                Update: {guard.lastGpsUpdate}
                {guard.gpsAccuracyMeters ? ` (±${guard.gpsAccuracyMeters}m)` : ''}
              </p>
              <p className="font-mono">
                {coords.lat.toFixed(5)}, {coords.lng.toFixed(5)}
              </p>
            </div>
          </div>
        </InfoWindow>
      )}
    </>
  );
}

function LocationMarkerItem({
  location,
  isInfoOpen,
  onSelect,
  onCloseInfo,
}: {
  location: LocationRecord;
  isInfoOpen: boolean;
  onSelect: () => void;
  onCloseInfo: () => void;
}) {
  const [markerRef, marker] = useAdvancedMarkerRef();
  const rawCoords = getCoords(location.latitude, location.longitude);
  const coords = isWithinGhana(rawCoords) ? rawCoords : null;
  if (!coords) return null;

  return (
    <>
      <AdvancedMarker
        ref={markerRef}
        position={coords}
        onClick={onSelect}
        title={`${location.name} (${location.postCode})`}
        zIndex={100}
      >
        <Pin
          background="#10213D"
          borderColor="#10A878"
          glyphColor="#FFFFFF"
          scale={0.88}
        />
      </AdvancedMarker>

      {isInfoOpen && marker && (
        <InfoWindow anchor={marker} maxWidth={250} onCloseClick={onCloseInfo}>
          <div className="p-1 text-slate-900 space-y-1 min-w-[180px]">
            <p className="text-xs font-bold text-[#10213D]">{location.name}</p>
            <p className="text-[11px] text-slate-600">{location.address}</p>
            <div className="text-[10px] text-slate-500 pt-1 border-t border-slate-200 space-y-0.5">
              <p>Client: {location.clientName}</p>
              <p>
                Guards: {location.onDutyCount}/{location.assignedGuardsCount} on duty
              </p>
              <p className="font-mono">
                {coords.lat.toFixed(5)}, {coords.lng.toFixed(5)}
              </p>
            </div>
          </div>
        </InfoWindow>
      )}
    </>
  );
}

function ApiLoadMonitor({ onAuthError }: { onAuthError: () => void }) {
  const status = useApiLoadingStatus();
  useEffect(() => {
    if (status === APILoadingStatus.AUTH_FAILURE || status === APILoadingStatus.FAILED) {
      onAuthError();
    }
  }, [status, onAuthError]);
  return null;
}

export function OperationsMap({
  guards,
  locations = [],
  selectedGuardId,
  sosGuardIds = [],
  onSelectGuard,
  onUpdateLocationCoords,
  realtimeConnected = false,
  heightClass = 'h-72',
  showLegend = true,
  gestureHandling = 'cooperative',
}: OperationsMapProps) {
  const { theme } = useTheme();
  const apiKey = import.meta.env.VITE_GOOGLE_MAPS_API_KEY as string | undefined;
  const sosGuardSet = useMemo(() => new Set(sosGuardIds), [sosGuardIds]);

  const [mapType, setMapType] = useState<GoogleMapTypeId>('roadmap');
  const [openGuardInfoId, setOpenGuardInfoId] = useState<string | null>(null);
  const [openLocationInfoId, setOpenLocationInfoId] = useState<string | null>(null);
  const [fitTrigger, setFitTrigger] = useState(0);
  const [panTarget, setPanTarget] = useState<{
    lat: number;
    lng: number;
    zoom?: number;
    seq: number;
  } | null>(null);
  const [pinLocationId, setPinLocationId] = useState<string>('');
  const [pinSaving, setPinSaving] = useState(false);
  const [mapLoadError, setMapLoadError] = useState(false);

  const guardsWithCoords = useMemo(
    () => guards.filter((g) => isWithinGhana(getCoords(g.latitude, g.longitude))),
    [guards],
  );

  const locationsWithCoords = useMemo(
    () => locations.filter((l) => isWithinGhana(getCoords(l.latitude, l.longitude))),
    [locations],
  );

  const allPoints = useMemo(() => {
    const pts: Array<{ lat: number; lng: number }> = [];
    for (const g of guardsWithCoords) {
      const c = getCoords(g.latitude, g.longitude);
      if (isWithinGhana(c)) pts.push(c);
    }
    for (const l of locationsWithCoords) {
      const c = getCoords(l.latitude, l.longitude);
      if (isWithinGhana(c)) pts.push(c);
    }
    return pts;
  }, [guardsWithCoords, locationsWithCoords]);

  const pointsKey = useMemo(
    () => allPoints.map((p) => `${p.lat.toFixed(5)},${p.lng.toFixed(5)}`).join('|'),
    [allPoints],
  );

  const selectedGuard = useMemo(
    () => guardsWithCoords.find((g) => g.id === selectedGuardId) ?? null,
    [guardsWithCoords, selectedGuardId],
  );

  const selectedCoord = selectedGuard
    ? getCoords(selectedGuard.latitude, selectedGuard.longitude)
    : null;

  const selectedCoordKey = selectedCoord
    ? `${selectedGuard?.id}:${selectedCoord.lat.toFixed(5)},${selectedCoord.lng.toFixed(5)}`
    : '';

  const initialViewport = useMemo(() => resolveInitialMapViewport(allPoints), [allPoints]);

  const handleCenterOnMe = () => {
    if (typeof navigator === 'undefined' || !('geolocation' in navigator)) return;
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        const current = { lat: pos.coords.latitude, lng: pos.coords.longitude };
        if (isWithinGhana(current)) {
          setPanTarget({
            lat: current.lat,
            lng: current.lng,
            zoom: DEFAULT_OPERATIONS_ZOOM,
            seq: Date.now(),
          });
        } else {
          setPanTarget({
            lat: GHANA_DEFAULT_CENTER.lat,
            lng: GHANA_DEFAULT_CENTER.lng,
            zoom: DEFAULT_OPERATIONS_ZOOM,
            seq: Date.now(),
          });
        }
      },
      () => {
        // Ignore if user declines geolocation permission
      },
      { enableHighAccuracy: true, timeout: 5000 },
    );
  };

  const handleMapClick = async (ev: { detail: { latLng?: { lat: number; lng: number } | null } }) => {
    if (!pinLocationId || !onUpdateLocationCoords || !ev.detail.latLng) return;
    const { lat, lng } = ev.detail.latLng;
    setPinSaving(true);
    try {
      await onUpdateLocationCoords(pinLocationId, { latitude: lat, longitude: lng });
      setPinLocationId('');
    } finally {
      setPinSaving(false);
    }
  };

  const cycleMapType = () => {
    const order: GoogleMapTypeId[] = ['roadmap', 'hybrid', 'satellite', 'terrain'];
    const idx = order.indexOf(mapType);
    setMapType(order[(idx + 1) % order.length]);
  };

  const unpinnedLocations = useMemo(
    () => locations.filter((l) => getCoords(l.latitude, l.longitude) === null),
    [locations],
  );

  return (
    <div className="flex flex-col">
      <div
        className={`relative w-full ${heightClass} rounded-xl overflow-hidden border border-slate-200 dark:border-[#1E2E4A] bg-[#0D1A30]`}
        data-testid="operations-map"
      >
        {!apiKey || mapLoadError ? (
          <div className="w-full h-full flex flex-col items-center justify-center p-6 text-center bg-slate-100 dark:bg-[#0D1A30] text-slate-600 dark:text-slate-300 space-y-2">
            <MapPin className="w-8 h-8 text-[#10A878]" />
            <p className="text-sm font-bold text-slate-900 dark:text-white">
              {!apiKey
                ? 'Google Maps API Key Required'
                : 'Unable to Load Google Maps'}
            </p>
            <p className="text-xs max-w-md text-slate-500 dark:text-slate-400">
              {!apiKey
                ? 'Configure VITE_GOOGLE_MAPS_API_KEY in your environment to render real-time Google Maps guard tracking.'
                : 'Check your Google Maps Platform API key restrictions or daily quota settings.'}
            </p>
          </div>
        ) : (
          <APIProvider apiKey={apiKey} libraries={['marker']} language="en" region="GH">
            <ApiLoadMonitor onAuthError={() => setMapLoadError(true)} />
            <div style={{ width: '100%', height: '100%' }}>
              <GoogleMap
                mapId="DEMO_MAP_ID"
                defaultCenter={initialViewport.center}
                defaultZoom={initialViewport.zoom}
                minZoom={MIN_OPERATIONAL_ZOOM}
                maxZoom={MAX_OPERATIONAL_ZOOM}
                restriction={GHANA_MAP_RESTRICTION}
                colorScheme={theme === 'dark' ? ColorScheme.DARK : ColorScheme.LIGHT}
                mapTypeId={mapType}
                gestureHandling={gestureHandling}
                disableDefaultUI={false}
                streetViewControl={false}
                mapTypeControl={false}
                fullscreenControl={false}
                internalUsageAttributionIds={GMP_ATTRIBUTION_IDS}
                onClick={(e) => void handleMapClick(e)}
                style={{ width: '100%', height: '100%' }}
              >
                <MapViewportController
                  pointsKey={pointsKey}
                  points={allPoints}
                  selectedCoordKey={selectedCoordKey}
                  selectedCoord={selectedCoord}
                  fitTrigger={fitTrigger}
                  panTarget={panTarget}
                />

                {locationsWithCoords.map((loc) => (
                  <LocationMarkerItem
                    key={`loc-${loc.id}`}
                    location={loc}
                    isInfoOpen={openLocationInfoId === loc.id}
                    onSelect={() => {
                      setOpenGuardInfoId(null);
                      setOpenLocationInfoId(loc.id);
                    }}
                    onCloseInfo={() => setOpenLocationInfoId(null)}
                  />
                ))}

                {guardsWithCoords.map((guard) => (
                  <GuardMarkerItem
                    key={guard.id}
                    guard={guard}
                    isSelected={guard.id === selectedGuardId}
                    isSos={sosGuardSet.has(guard.id)}
                    isInfoOpen={openGuardInfoId === guard.id}
                    onSelect={() => {
                      setOpenLocationInfoId(null);
                      setOpenGuardInfoId(guard.id);
                      onSelectGuard?.(guard);
                    }}
                    onCloseInfo={() => setOpenGuardInfoId(null)}
                  />
                ))}
              </GoogleMap>
            </div>
          </APIProvider>
        )}

        {/* Top-Right Operational Controls */}
        <div className="absolute top-3 right-3 z-20 flex flex-wrap items-center gap-1.5">
          {onUpdateLocationCoords && locations.length > 0 && (
            <div className="flex items-center gap-1 bg-white/95 dark:bg-[#10213D]/95 backdrop-blur-sm border border-slate-200 dark:border-[#24395D] rounded-lg px-2 py-1 shadow-sm">
              <Crosshair className="w-3.5 h-3.5 text-[#10A878] shrink-0" />
              <select
                value={pinLocationId}
                onChange={(e) => setPinLocationId(e.target.value)}
                disabled={pinSaving}
                aria-label="Select station to pin on Google Map"
                className="bg-transparent text-[11px] font-semibold text-slate-700 dark:text-slate-200 focus:outline-none max-w-[140px]"
              >
                <option value="" className="text-slate-900">
                  {pinSaving ? 'Saving pin...' : 'Pin Station...'}
                </option>
                {locations.map((loc) => (
                  <option key={loc.id} value={loc.id} className="text-slate-900">
                    {loc.name}
                    {getCoords(loc.latitude, loc.longitude) ? ' ✓' : ' (No Pin)'}
                  </option>
                ))}
              </select>
            </div>
          )}

          <div className="flex items-center gap-1 bg-white/95 dark:bg-[#10213D]/95 backdrop-blur-sm border border-slate-200 dark:border-[#24395D] rounded-lg p-1 shadow-sm">
            <button
              type="button"
              onClick={cycleMapType}
              title={`Map layer: ${mapType}`}
              aria-label={`Switch map type (current ${mapType})`}
              className="px-2 py-1 rounded hover:bg-slate-100 dark:hover:bg-white/10 text-slate-700 dark:text-slate-200 text-[11px] font-semibold flex items-center gap-1 capitalize"
            >
              <Layers className="w-3.5 h-3.5 text-[#10A878]" />
              <span>{mapType}</span>
            </button>
            <button
              type="button"
              onClick={() => setFitTrigger((c) => c + 1)}
              title={allPoints.length > 0 ? 'Fit active markers in Ghana' : 'Center on zoomed-in Ghana view'}
              aria-label="Fit markers or reset Ghana map view"
              className="p-1.5 rounded hover:bg-slate-100 dark:hover:bg-white/10 text-slate-700 dark:text-slate-200"
            >
              <LocateFixed className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              onClick={handleCenterOnMe}
              title="Center on my current location (within Ghana)"
              aria-label="Center on my location"
              className="p-1.5 rounded hover:bg-slate-100 dark:hover:bg-white/10 text-slate-700 dark:text-slate-200"
            >
              <Navigation className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>

        {/* Pinning instruction pill */}
        {pinLocationId && (
          <div className="absolute top-14 left-3 right-3 sm:right-auto z-20 px-3 py-1.5 rounded-lg bg-[#10A878] text-white text-xs font-bold shadow-lg flex items-center gap-2">
            <Crosshair className="w-3.5 h-3.5 shrink-0" />
            <span>
              Click on the Ghana map to pin{' '}
              {locations.find((l) => l.id === pinLocationId)?.name ?? 'station'} coordinates
            </span>
            <button
              type="button"
              onClick={() => setPinLocationId('')}
              className="ml-2 underline text-[11px] font-semibold"
            >
              Cancel
            </button>
          </div>
        )}

        {/* Helpful empty-coordinates notice when sites/guards exist without GPS fix yet */}
        {apiKey && !mapLoadError && allPoints.length === 0 && (guards.length > 0 || unpinnedLocations.length > 0) && !pinLocationId && (
          <div className="absolute top-3 left-3 z-20 max-w-xs px-3 py-2 rounded-lg bg-[#10213D]/90 text-white text-[11px] backdrop-blur-sm border border-white/10 space-y-1">
            <p className="font-bold text-emerald-300">Ghana Live Operations Map</p>
            <p className="text-slate-300 leading-snug">
              Guards appear automatically when reporting On Duty in Ghana with GPS, or select a station in &ldquo;Pin Station...&rdquo; and click the map.
            </p>
          </div>
        )}

        {/* Bottom-Left Live Telemetry Status */}
        <div className="absolute bottom-8 left-3 z-20 px-2.5 py-1.5 rounded-md bg-[#10213D]/90 text-white text-[11px] font-medium backdrop-blur-sm border border-white/10 flex items-center gap-2">
          <span className="flex items-center gap-1 text-emerald-300 font-semibold">
            <Radio className={`w-3 h-3 ${realtimeConnected ? 'animate-pulse' : 'opacity-50'}`} />
            <span>Ghana · {realtimeConnected ? 'Realtime' : 'Syncing'}</span>
          </span>
          <span className="text-white/40">·</span>
          <span>
            {guards.length} On Duty ({guardsWithCoords.filter((g) => g.gpsSource === 'device').length} Live GPS)
          </span>
        </div>
      </div>

      {showLegend && (
        <div className="flex flex-wrap items-center gap-5 mt-3 text-xs font-medium text-slate-600 dark:text-slate-300">
          {sosGuardSet.size > 0 && (
            <div className="flex items-center gap-2 text-red-600 dark:text-red-400 font-bold">
              <span className="w-2.5 h-2.5 rounded-full bg-red-600 animate-ping" aria-hidden="true" />
              <span>Active SOS Panic ({sosGuardSet.size})</span>
            </div>
          )}
          <div className="flex items-center gap-2">
            <span className="w-2.5 h-2.5 rounded-full bg-[#10A878]" aria-hidden="true" />
            <span>On Duty · Live GPS</span>
          </div>
          <div className="flex items-center gap-2">
            <span className="w-2.5 h-2.5 rounded-full bg-amber-500" aria-hidden="true" />
            <span>Location Stale</span>
          </div>
          <div className="flex items-center gap-2">
            <span className="w-2.5 h-2.5 rounded-full bg-[#10213D] ring-2 ring-[#10A878]" aria-hidden="true" />
            <span>Registered Station</span>
          </div>
        </div>
      )}
    </div>
  );
}
