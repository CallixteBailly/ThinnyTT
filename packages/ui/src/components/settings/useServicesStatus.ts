import { useEffect, useState, type Dispatch, type SetStateAction } from "react";
import { api, type ServicesStatusPayload } from "../../api";

/**
 * The state of the outside services, read from the daemon once when a tab opens, and read again
 * after each command a tab sends it. Each tab of the settings calls this hook on its own: the
 * status is read when the tab opens, not when the console starts.
 */
export function useServicesStatus(): {
  /** What the daemon says of the services; null until it answered, or when it never did. */
  services: ServicesStatusPayload | null;
  /** Patches what is shown without asking the daemon again, after an answer that carries it. */
  setServices: Dispatch<SetStateAction<ServicesStatusPayload | null>>;
  /** Reads the daemon again, after a command that changed a service. */
  reload: () => Promise<void>;
} {
  const [services, setServices] = useState<ServicesStatusPayload | null>(null);

  useEffect(() => {
    let active = true;
    api
      .getServicesStatus()
      .then((res) => {
        if (active) setServices(res);
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, []);

  const reload = async () => {
    setServices(await api.getServicesStatus());
  };

  return { services, setServices, reload };
}
