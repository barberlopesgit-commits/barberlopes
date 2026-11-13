import { app } from './app.js';
import { config } from './config.js';
import { prisma } from './db.js';
import { startReminders } from './services/reminders.js';
import { startMediaCleanup } from './services/media.js';
import { checkStorage } from './services/storage.js';
import { startOrderJobs } from './services/orders.js';
import { startVipJobs } from './services/vip.js';
import { startFinanceJobs } from './services/finance.js';
import { startCampaignJobs } from './services/campaigns.js';

const server = app.listen(config.PORT, () => console.log(`API em http://localhost:${config.PORT} (${config.NODE_ENV}, whatsapp: ${config.WHATSAPP_PROVIDER})`));
if (config.REMINDERS_ENABLED) { startReminders(); startCampaignJobs(); } // envios automáticos pelo WhatsApp
checkStorage();
startMediaCleanup();
startOrderJobs();
startVipJobs();
startFinanceJobs();

for (const sig of ['SIGINT', 'SIGTERM']) {
  process.on(sig, async () => { server.close(); await prisma.$disconnect(); process.exit(0); });
}
