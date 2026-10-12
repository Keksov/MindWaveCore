import { hostRouter } from '@hostkit/app/host-router'
import routes from './routes'

// GCY2.1 (gnauralcity, GCY-D17): the router itself (hash history, scroll to top) is HostKitCore's,
// the same for every host; MindWave's are its routes.
export default hostRouter(routes)
