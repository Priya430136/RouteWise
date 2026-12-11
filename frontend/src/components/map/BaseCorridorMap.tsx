import { MapContainer, TileLayer } from 'react-leaflet';
import { APP_CONFIG } from '../../config/appConfig';

export function BaseCorridorMap() {
  return (
    <div className="relative w-full h-[360px] lg:h-full lg:min-h-[400px] rounded-xl overflow-hidden border border-slate-200 bg-slate-100">
      <MapContainer
        center={APP_CONFIG.map.defaultCenter}
        zoom={APP_CONFIG.map.defaultZoom}
        scrollWheelZoom
        className="w-full h-full z-0"
      >
        <TileLayer
          attribution={APP_CONFIG.map.tileAttribution}
          url={APP_CONFIG.map.tileUrl}
        />
      </MapContainer>
    </div>
  );
}
