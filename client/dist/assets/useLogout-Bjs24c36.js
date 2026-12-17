import{e as r,c as g,g as c,D as l}from"./index-Yvyy4ruj.js";import{u as y,r as n}from"./react-CTrHaQl_.js";/**
 * @license lucide-react v0.468.0 - ISC
 *
 * This source code is licensed under the ISC license.
 * See the LICENSE file in the root directory of this source tree.
 */const L=r("LogOut",[["path",{d:"M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4",key:"1uf3rs"}],["polyline",{points:"16 17 21 12 16 7",key:"1gabdz"}],["line",{x1:"21",x2:"9",y1:"12",y2:"12",key:"1uyos4"}]]);function k(s){const{logout:o}=g(),{toast:a}=c(),e=y(),[t,u]=n.useState(!1);return{signOut:n.useCallback(async()=>{if(!t){u(!0);try{await l({logout:o,notify:a,goTo:i=>e(i),destination:s})}finally{u(!1)}}},[t,o,a,e,s]),signingOut:t}}export{L,k as u};
