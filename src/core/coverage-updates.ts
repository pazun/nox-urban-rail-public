import { z } from 'zod';

const IsoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const SafeUrl = z.string().refine((value) => {
  try {
    const u = new URL(value);
    if (u.protocol !== 'http:' && u.protocol !== 'https:') return false;
    if (u.username || u.password) return false;
    const h = u.hostname.toLowerCase();
    return h !== 'localhost' && h !== '0.0.0.0' && h !== '[::1]' && h !== '::1' && !h.endsWith('.local')
      && !/^(127|10)\./.test(h) && !/^192\.168\./.test(h) && !/^169\.254\./.test(h) && !/^172\.(1[6-9]|2\d|3[01])\./.test(h);
  } catch { return false; }
}, 'Expected a public http(s) URL without credentials');

export const UpdateSourceSchema = z.object({
  title: z.string().min(1), url: SafeUrl, retrieved: IsoDate, note: z.string().optional(),
});
export const MetricChangeSchema = z.object({
  key: z.enum(['openLines', 'openServices', 'openStations', 'lineStationInstances', 'transfers', 'missingShapes']),
  label: z.string().min(1), before: z.number().int().nonnegative(), after: z.number().int().nonnegative(),
}).refine((d) => d.before !== d.after, 'Metric change must actually differ');

export const UpdateCommitSchema = z.object({
  short: z.string().min(7), full: z.string().min(7), date: IsoDate, title: z.string().min(1), url: SafeUrl,
});

export const UpdateChangeSchema = z.object({
  id: z.string().min(1), cityId: z.string().min(1), city: z.string().min(1),
  countryCode: z.string().length(2), country: z.string().min(1),
  status: z.enum(['corrected', 'sampled', 'blocked']), level: z.string().min(1),
  summary: z.string().min(1), notes: z.string().min(1),
  published: IsoDate, sourceChecked: IsoDate, baselineCommit: z.string().min(7),
  commit: UpdateCommitSchema,
  metricChanges: z.array(MetricChangeSchema),
  coverage: z.object({
    status: z.enum(['validated', 'checked', 'partial', 'missing']),
    errors: z.number().int().nonnegative(), warnings: z.number().int().nonnegative(), failedChecks: z.array(z.string()),
  }),
  gaps: z.array(z.string()), sources: z.array(UpdateSourceSchema),
  mapUrl: z.string().regex(/^\/[a-z0-9-]+$/),
});

export const CoverageUpdatesSchema = z.object({
  schemaVersion: z.literal(1),
  audit: z.object({
    date: IsoDate, dataCommit: z.string().min(7), baselineCommit: z.string().min(7),
    publication: UpdateCommitSchema,
    totals: z.object({
      networks: z.number().int(), countries: z.number().int(), lines: z.number().int(), linesAll: z.number().int(),
      openStations: z.number().int(), stationRecords: z.number().int(),
      warnings: z.number().int(), errors: z.number().int(),
      validated: z.number().int(), checked: z.number().int(), partial: z.number().int(), missing: z.number().int(),
      verification: z.object({
        inventoried: z.number().int(), sampled: z.number().int(), verified: z.number().int(),
        corrected: z.number().int(), blocked: z.number().int(),
      }),
    }),
  }),
  releases: z.array(UpdateCommitSchema.extend({ changed: z.array(z.string()) })),
  changes: z.array(UpdateChangeSchema),
  gapSummary: z.object({
    partialNetworks: z.array(z.object({
      id: z.string(), city: z.string(), countryCode: z.string().length(2), country: z.string(),
      failedChecks: z.array(z.string()), warnings: z.number().int(), errors: z.number().int(), missingShapes: z.number().int(),
    })),
    missingNetworks: z.array(z.object({
      id: z.string(), city: z.string(), countryCode: z.string().length(2), country: z.string(),
      failedChecks: z.array(z.string()), warnings: z.number().int(), errors: z.number().int(), missingShapes: z.number().int(),
    })),
    themes: z.object({
      networksWithGaps: z.number().int(), withoutTimetable: z.number().int(), estimatedTimes: z.number().int(),
      noStepFree: z.number().int(), inferredTransfers: z.number().int(), assignedColours: z.number().int(),
      missingNames: z.number().int(), missingShapesNetworks: z.number().int(), missingShapes: z.number().int(),
      warnings: z.number().int(), errors: z.number().int(), warningsNetworks: z.number().int(), noIndependentCount: z.number().int(),
    }),
    referenceLists: z.array(z.object({
      title: z.string(), url: SafeUrl, license: z.string(), retrieved: IsoDate,
      total: z.number().int(), found: z.number().int(),
      gaps: z.array(z.object({
        country: z.string().length(2), city: z.string(), name: z.string(),
        reason: z.string().optional(), network: z.string().optional(), result: z.string().optional(),
      })),
    })),
  }),
});
export type CoverageUpdates = z.infer<typeof CoverageUpdatesSchema>;
