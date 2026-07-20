/// <reference types="vite/client" />

declare namespace google.maps {
  interface MapOptions {}
  class Map {}
  class Geocoder {}
  class LatLngBounds {}
  class Marker {
    constructor(opts?: any);
    setZIndex(zIndex: number): void;
    setAnimation(animation: any): void;
  }
  class Circle {}
  namespace event {
    function trigger(map: any, event: string): void;
    function addListenerOnce(map: any, event: string, listener: () => void): void;
  }
  namespace places {
    class Autocomplete {}
  }
  enum MapTypeId {
    HYBRID,
    ROADMAP,
  }
  enum Animation {
    BOUNCE,
  }
}
