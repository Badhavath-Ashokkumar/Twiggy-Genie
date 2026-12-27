export const config = {
  port: Number(process.env.PORT ?? 3000),
  databaseUrl: process.env.DATABASE_URL ?? '',          // empty => embedded PGlite
  pgliteDir: process.env.PGLITE_DIR,                    // unset => in-memory
  datasetDir: process.env.DATASET_DIR ?? 'data',
  confirmationTtlMs: Number(process.env.CONFIRMATION_TTL_SECONDS ?? 600) * 1000,
  orderStepMs: Number(process.env.ORDER_STEP_SECONDS ?? 30) * 1000,
  highValueLimit: 2000,
  travelKmPerHour: 20,
  llm: {
    baseUrl: process.env.LLM_BASE_URL ?? '',
    apiKey: process.env.LLM_API_KEY ?? '',
    model: process.env.LLM_MODEL ?? '',
  },
};
