import { useEffect, useRef, useState } from "react";
import { getCurrentPosition, reverseGeocode } from "@/lib/location";
import { useAuth } from "@/store/AuthContext";
import { isCityPickedByHand, useComplaints } from "@/store/ComplaintsContext";
import { useToast } from "@/store/ToastContext";

/** Once per page load, so moving around the app does not keep asking for the location. */
let attempted = false;

/**
 * Switches to the city the person is in. It stays silent when location is unavailable, never
 * replaces a city picked by hand, and leaves the staff dashboard's city alone.
 * Returns true while detecting.
 */
export function useAutoDetectCity(): boolean {
  const { loading, isStaff } = useAuth();
  const complaints = useComplaints();
  const { toast } = useToast();
  const [detecting, setDetecting] = useState(false);

  // Detection takes seconds, so read whatever is current when it finishes.
  const latest = useRef(complaints);
  latest.current = complaints;

  useEffect(() => {
    if (attempted || loading || isStaff || isCityPickedByHand()) return;
    attempted = true;
    setDetecting(true);

    void (async () => {
      try {
        const position = await getCurrentPosition({ precise: false });
        const place = await reverseGeocode(position.lat, position.lng);
        const detected = place.city?.replace(/\s+(district|mandal)$/i, "").trim();
        const { cities, selectedCity, setSelectedCity, addCustomCity } = latest.current;
        if (!detected || isCityPickedByHand() || detected.toLowerCase() === selectedCity.toLowerCase()) return;

        const known = cities.find((city) => city.toLowerCase() === detected.toLowerCase());
        if (known) {
          setSelectedCity(known, "gps");
          toast({ title: `Showing issues in ${known}`, description: "Detected from your location.", variant: "success" });
        } else {
          addCustomCity(detected, "gps");
        }
      } catch {
        // Permission refused or no signal: keep the current city.
      } finally {
        setDetecting(false);
      }
    })();
  }, [loading, isStaff, toast]);

  return detecting;
}
