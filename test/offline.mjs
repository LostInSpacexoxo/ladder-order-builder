// Cover both SDK HTTP transports, including child CLI processes via --import.
import net from 'node:net'
function offline() {
  throw new Error('Network disabled for offline tests')
}
net.Socket.prototype.connect = offline
globalThis.fetch = offline
