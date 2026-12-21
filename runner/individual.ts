import { individualSocket } from '../protocol.ts'
import { startEngine } from './main.ts'

// Separate entrypoint so that an older image lacking this capability will
// exit, never replace the default socket. Leave existing listeners intact.
const path = individualSocket(process.argv[2] ?? '')
if (!path) throw new Error('Provide a valid network ID.')
startEngine(path)
