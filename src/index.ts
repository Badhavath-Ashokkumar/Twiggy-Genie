import { openAiCompatible } from './agent/llm.ts';
import { config } from './config.ts';
import { createApp } from './http/app.ts';
import { createServices } from './services/index.ts';

const services = await createServices();
setInterval(() => services.orders.advance().catch((e) => console.error('simulator', e.message)), 5000);
createApp(services, openAiCompatible).listen(config.port, () => console.log(`Twiggy Genie on http://localhost:${config.port}`));
