export interface HealthPayload {
  readonly status: "ok";
  readonly service: "radardev";
}

export function getHealthPayload(): HealthPayload {
  return {
    status: "ok",
    service: "radardev",
  };
}
