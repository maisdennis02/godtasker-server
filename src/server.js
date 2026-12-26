import 'dotenv/config';
import { serverHttp, io } from './http';
import logger from './lib/logger';
import { registerSocket } from './lib/chatRooms';
import { startApprovalOverdueNotifier } from './lib/approvalOverdueNotifier';
import { startServiceChecks } from './lib/health';

const PORT = Number(process.env.PORT) || 3333;

io.on('connection', registerSocket);

serverHttp.listen(PORT, () => {
  logger.info(`LalaTask server listening on http://localhost:${PORT}`);
  startApprovalOverdueNotifier();
  startServiceChecks();
});
