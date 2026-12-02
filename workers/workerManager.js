import { issueAnalyseWorker } from './worker.js';
import { getIssueAnalyseQueue } from '../config/bullmq.js';
import { v4 as uuidv4 } from 'uuid';
import workerConfig from '../constants/workerConfig.js';
import logger from '../utils/logger.js';

const MIN_WORKERS = workerConfig.MIN_WORKERS;
const MAX_WORKERS = workerConfig.MAX_WORKERS;
const MAX_JOBS_PER_WORKER = workerConfig.MAX_JOBS_PER_WORKER;
const CHECK_INTERVAL = workerConfig.CHECK_INTERVAL; // Check every 10 seconds

const workers = {
    //workerId: {workerInstance: instance of worker, activeJobs: number of jobs currently processing}
    //example:
    // workers={
    //     id1:{workerInstance: instance1, activeJobs: 2},
    //     id2:{workerInstance: instance2, activeJobs: 0},
    // }

    //workers=[[id1, {workerInstance:a, activeJobs:b}],
    //         [id2, {workerInstance:c, activeJobs:d}]]
};

export const workerManager = () => {
    const createWorker = () => {
        const id = uuidv4();
        workers[id] = { workerInstance: issueAnalyseWorker(), activeJobs: 0 };
        workers[id].workerInstance.on('active', () => {
            workers[id].activeJobs++;
        });
        workers[id].workerInstance.on('completed', () => {
            workers[id].activeJobs = Math.max(0, workers[id].activeJobs - 1);
        });
        workers[id].workerInstance.on('failed', () => {
            workers[id].activeJobs = Math.max(0, workers[id].activeJobs - 1);
        });
    };

    for (let i = 0; i < MIN_WORKERS; i++) {
        createWorker();
    }
    logger.info('Initial workers started');

    const calculateTargetWorker = async () => {
        const queue = getIssueAnalyseQueue();
        const counts = await queue.getJobCounts('wait', 'active');
        logger.debug(
            { queue: queue.name, waiting: counts.wait, active: counts.active },
            'Queue counts',
        );

        const activeJobs = counts.wait + counts.active;

        return Math.min(
            Math.max(MIN_WORKERS, Math.ceil((activeJobs || 0) / MAX_JOBS_PER_WORKER)),
            MAX_WORKERS,
        );
    };

    setInterval(async () => {
        try {
            const workerCount = Object.keys(workers).length;

            const targetWorkerCount = await calculateTargetWorker();

            if (targetWorkerCount > workerCount) {
                const workersToAdd = targetWorkerCount - workerCount;
                for (let i = 0; i < workersToAdd; i++) {
                    createWorker();
                    logger.info({ total: Object.keys(workers).length }, 'Worker added');
                }
            } else if (targetWorkerCount < workerCount && workerCount > MIN_WORKERS) {
                const idleWorkers = Object.entries(workers).filter(
                    (worker) => worker[1].activeJobs === 0,
                );
                if (idleWorkers.length > 0) {
                    const workersToRemove = workerCount - targetWorkerCount;
                    for (let i = 0; i < workersToRemove && i < idleWorkers.length; i++) {
                        const [id, worker] = idleWorkers[i];
                        await worker.workerInstance.close();
                        delete workers[id];
                    }
                    logger.info({ total: Object.keys(workers).length }, 'Worker scaled down');
                }
            }
        } catch (error) {
            logger.error({ err: error.message }, 'Worker manager failed');
        }
    }, CHECK_INTERVAL);
};
