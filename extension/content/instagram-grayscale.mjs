import {NavigationSurfaceSession} from './navigation-surface.mjs';

const PROTECTED='[data-focurve-ui], [data-focurve-restriction], input[type="password"], form[action*="/accounts/"]';
// Grayscale follows Instagram navigation, including the message inbox and threads.
const routeAllowed=url=>!/^\/(?:accounts|challenge|oauth|login|auth|two_factor)(?:\/|$)/i.test(url.pathname);
function collect(document){
  const targets=new Set();
  const visit=node=>{
    if(node.closest(PROTECTED))return;
    if(node.querySelector(PROTECTED)){for(const child of node.children)visit(child);}
    else targets.add(node);
  };
  // Instagram includes navigation and panels portaled outside MAIN.
  // Split protected branches instead of limiting coverage to semantic roots.
  for(const root of document.body.children)if(!root.matches('script, style, link, meta'))visit(root);
  return targets;
}

export class InstagramGrayscaleSession extends NavigationSurfaceSession {
  constructor(document,options){super(document,options,{feature_id:'IG-06',prefix:'INSTAGRAM_GRAYSCALE',routeAllowed,collect});}
}
