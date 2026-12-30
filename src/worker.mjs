import { parentPort, workerData } from 'node:worker_threads'
import { analyze } from './engine.mjs'
parentPort.postMessage(analyze(workerData.args, workerData.full))
