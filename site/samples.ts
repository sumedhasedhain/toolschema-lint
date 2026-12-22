import bookings from '../examples/bookings.json' with { type: 'json' };
import openingHours from '../examples/opening-hours.json' with { type: 'json' };
import outline from '../examples/outline.json' with { type: 'json' };

/** Synthetic examples. No real service is described. */
export const SAMPLES: [string, unknown][] = [
  ['Bookings (MCP)', bookings],
  ['Recursive outline (Anthropic)', outline],
  ['Portable tool (OpenAI)', openingHours],
];
