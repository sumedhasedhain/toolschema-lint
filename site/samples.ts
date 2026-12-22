/** Synthetic examples. No real service is described. */
const bookings = {
  tools: [
    {
      name: 'search_flights',
      description:
        'Searches one-way flights. Use it when the user asks for flight options. Returns at most 20 offers.',
      inputSchema: {
        type: 'object',
        properties: {
          from: {
            type: 'string',
            description: 'Departure airport, IATA code.',
            pattern: '^[A-Z]{3}$',
          },
          to: { type: 'string', description: 'Arrival airport, IATA code.', pattern: '^[A-Z]{3}$' },
          date: { type: 'string', format: 'date', description: 'Departure date.' },
          passengers: {
            type: 'integer',
            minimum: 1,
            maximum: 9,
            description: 'Number of travellers.',
          },
          cabin: { type: 'integer', enum: [1, 2, 3] },
        },
        required: ['from', 'to', 'date'],
      },
    },
    {
      name: 'pay.booking',
      description: 'Pays for a held booking and returns the receipt number.',
      inputSchema: {
        type: 'object',
        properties: {
          booking: { $ref: '#/$defs/reference' },
          method: {
            description: 'How to pay: a stored card, or an invoice.',
            oneOf: [
              {
                type: 'object',
                properties: {
                  kind: { const: 'card', description: 'Pay by stored card.' },
                  card_id: { type: 'string', description: 'Stored card id.' },
                },
                required: ['kind', 'card_id'],
                additionalProperties: false,
              },
              {
                type: 'object',
                properties: {
                  kind: { const: 'invoice', description: 'Pay by invoice.' },
                  email: { type: 'string', format: 'email', description: 'Where to send it.' },
                },
                required: ['kind', 'email'],
                additionalProperties: false,
              },
            ],
          },
        },
        required: ['booking', 'method'],
        additionalProperties: false,
        $defs: {
          reference: {
            type: 'string',
            minLength: 6,
            maxLength: 6,
            description: 'Six-character booking reference.',
          },
        },
      },
    },
  ],
};

const clean = [
  {
    type: 'function',
    name: 'get_opening_hours',
    description:
      'Returns the opening hours of one library branch for one day. Use it when the user asks when a branch is open.',
    strict: true,
    parameters: {
      type: 'object',
      properties: {
        branch: { type: 'string', description: 'Branch name, for example "Harbour".' },
        day: { type: 'string', description: 'Day of the week in English, for example "Monday".' },
      },
      required: ['branch', 'day'],
      additionalProperties: false,
    },
  },
];

const tree = [
  {
    name: 'save_outline',
    description: 'Saves a document outline. Use it after the user has approved the headings.',
    input_schema: {
      type: 'object',
      properties: { root: { $ref: '#/$defs/heading', description: 'The top heading.' } },
      required: ['root'],
      additionalProperties: false,
      $defs: {
        heading: {
          type: 'object',
          properties: {
            text: { type: 'string', description: 'Heading text.' },
            children: {
              type: 'array',
              items: { $ref: '#/$defs/heading' },
              description: 'Headings below this one.',
            },
          },
          required: ['text', 'children'],
          additionalProperties: false,
        },
      },
    },
  },
];

export const SAMPLES: [string, unknown][] = [
  ['Bookings (MCP)', bookings],
  ['Recursive outline (Anthropic)', tree],
  ['Portable tool (OpenAI)', clean],
];
