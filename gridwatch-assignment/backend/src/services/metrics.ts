type CounterKey =
  | 'ingest_requests_total'
  | 'ingest_readings_total'
  | 'reading_processing_success_total'
  | 'reading_processing_failed_total'
  | 'alerts_created_total'
  | 'silent_sensors_detected_total'
  | 'alerts_escalated_total';

const counters: Record<CounterKey, number> = {
  ingest_requests_total: 0,
  ingest_readings_total: 0,
  reading_processing_success_total: 0,
  reading_processing_failed_total: 0,
  alerts_created_total: 0,
  silent_sensors_detected_total: 0,
  alerts_escalated_total: 0
};

const timings: Record<string, number[]> = {};

export function incrementMetric(key: CounterKey, by = 1) {
  counters[key] += by;
}

export function observeTiming(name: string, ms: number) {
  if (!timings[name]) timings[name] = [];
  timings[name].push(ms);

  if (timings[name].length > 200) {
    timings[name].shift();
  }
}

export function getMetricsSnapshot() {
  const timingSummary = Object.fromEntries(
    Object.entries(timings).map(([name, values]) => {
      const sorted = [...values].sort((a, b) => a - b);
      const avg = values.length ? values.reduce((a, b) => a + b, 0) / values.length : 0;
      const p95 = values.length
        ? sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * 0.95))]
        : 0;

      return [
        name,
        {
          count: values.length,
          avgMs: Number(avg.toFixed(2)),
          p95Ms: Number(p95.toFixed(2))
        }
      ];
    })
  );

  return {
    counters,
    timings: timingSummary,
    generatedAt: new Date().toISOString()
  };
}