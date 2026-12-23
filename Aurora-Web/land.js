'use strict';
// Metres, east / up / true north. The observer is fixed. Each ring samples the
// actual ground, with finer subdivisions near the road and progressively coarser
// samples towards the distant coast. Move the camera by rotation only.
function makeGround(buffer,aboveHorizon=false){
  const layers=[], words=new Uint32Array(buffer);
  if(words[0]!==4) throw Error('Could not read the elevation grids');
  let offset=1;
  for(let i=0;i<words[0];i++){
    const w=words[offset++],step=words[offset++];
    if(w<3||!(w&1)||!step||offset+w*w>words.length) throw Error('Invalid elevation grid dimensions');
    layers.push({w,step,half:w>>1,edge:step*((w>>1)-1),data:new Float32Array(buffer,offset*4,w*w)});
    offset+=w*w;
  }
  if(offset!==words.length) throw Error('Invalid elevation data length');
  function sample(grid,x,z){
    const {step,half,w,data}=grid, a=x/step+half,b=z/step+half;
    const i=Math.floor(a),j=Math.floor(b),u=a-i,v=b-j,k=j*w+i;
    return (data[k]*(1-u)+data[k+1]*u)*(1-v)+(data[k+w]*(1-u)+data[k+w+1]*u)*v;
  }
  const level=sample(layers[0],0,0),eye=level+1.7;
  function terrain(x,z,d){
    const size=Math.max(Math.abs(x),Math.abs(z));
    let i=0;
    while(i<layers.length-1&&size>=layers[i].edge)i++;
    const grid=layers[i];
    let h=sample(grid,x,z);
    if(i+1<layers.length&&size>.84*grid.edge){
      let s=(size/grid.edge-.84)/.16; s*=s*(3-2*s);
      h+=(sample(layers[i+1],x,z)-h)*s;
    }
    return h;
  }
  function ground(x,z,d,out,k){
    const dem=terrain(x,z,d);
    let y=dem;
    if(d<350){
      const [delta,road,wet,shoulder]=Road.surface(x,z,dem-level);
      let s=clamp((d-85)/85,0,1);s*=s*(3-2*s);
      y+=(delta+level-dem)*(1-s);
      if(out){
        const fade=clamp((320-d)/110,0,1);
        out[k+6]=road*fade;
        out[k+7]=wet*fade;
        out[k+8]=shoulder*fade;
      }
    }
    // Economic tangent-plane approximation of the Earth's drop, <7cm error at 23km.
    return y-eye-d*d/(2*6371000);
  }
  const steps=1536, sectors=24, distances=[];
  let r=0;
  while(r<110000){
    distances.push(r);
    r+=r<28?Math.max(.115,r*.012):r<480?Math.max(.37,r*.009):r<1500?r*.009:r*.014;
  }
  const rows=distances.length;
  const data=new Float32Array(rows*steps*10);
  const indices=new Uint32Array((rows-1)*steps*6);
  const horizon=new Float32Array(steps*3);
  for(let a=0;a<steps;a++){
    const s=Math.sin(a*TAU/steps),c=Math.cos(a*TAU/steps);
    let top=-Infinity;
    for(let j=0;j<rows;j++){
      const d=distances[j],x=s*d,z=c*d,k=10*(a*rows+j);
      data[k]=x; data[k+1]=ground(x,z,d,data,k); data[k+2]=z;
      if(d>0)top=Math.max(top,data[k+1]/d);
    }
    horizon.set([s,top,c],3*a);
  }
  // With the wallpaper's minimum pitch of 25° and half-FOV of 24°,
  // every visible ray points up, even on a very wide display. Keep any
  // triangle touching eye level and a 1 cm margin for rounding.
  const offsets=aboveHorizon?new Uint32Array(steps+1):null;
  const remap=aboveHorizon?new Uint32Array(rows*steps):null;
  let n=0;
  function triangle(a,b,c){
    if(aboveHorizon){
      if(data[10*a+1]<-.01&&data[10*b+1]<-.01&&data[10*c+1]<-.01)return;
      remap[a]=remap[b]=remap[c]=1;
    }
    indices[n++]=a;indices[n++]=b;indices[n++]=c;
  }
  for(let a=0;a<steps;a++){
    if(offsets)offsets[a]=n;
    const prev=(a+steps-1)%steps,next=(a+1)%steps;
    for(let j=0;j<rows;j++){
      const i=a*rows+j,k=10*i,b=next*rows+j;
      if(j+1<rows){
        triangle(i,i+1,b);
        triangle(b,i+1,b+1);
      }
      if(j===0){data[k+4]=1;continue;}
      const l=10*(prev*rows+j),m=b*10,f=(j+1<rows?k+10:k),h=k-10;
      const dx=data[f]-data[h],dy=data[f+1]-data[h+1],dz=data[f+2]-data[h+2];
      const ux=data[m]-data[l],uy=data[m+1]-data[l+1],uz=data[m+2]-data[l+2];
      const x=dy*uz-dz*uy,y=dz*ux-dx*uz,z=dx*uy-dy*ux;
      const inv=1/Math.sqrt(x*x+y*y+z*z);
      data[k+3]=x*inv;data[k+4]=y*inv;data[k+5]=z*inv;
    }
  }
  // Compact in place only after computing normals from the full grid.
  // Preserve the original strip order, including the seam at north.
  let vertices=data.length;
  if(aboveHorizon){
    offsets[steps]=n;
    vertices=0;
    for(let i=0;i<remap.length;i++){
      if(!remap[i])continue;
      remap[i]=vertices/10;
      data.copyWithin(vertices,10*i,10*i+10);
      vertices+=10;
    }
    for(let i=0;i<n;i++)indices[i]=remap[indices[i]];
  }
  const props=[];
  Road.build((x,z)=>ground(x,z,Math.hypot(x,z)),(a,b,c,kind)=>{
    if(aboveHorizon&&Math.max(Math.fround(a[1]),Math.fround(b[1]),Math.fround(c[1]))<-.01)return;
    const u=b[0]-a[0],v=b[1]-a[1],w=b[2]-a[2];
    const i=c[0]-a[0],j=c[1]-a[1],k=c[2]-a[2];
    const x=v*k-w*j,y=w*i-u*k,z=u*j-v*i;
    const scale=(x*a[0]+y*a[1]+z*a[2]>0?-1:1)/Math.max(1.e-9,Math.hypot(x,y,z));
    for(const pt of [a,b,c])props.push(...pt,x*scale,y*scale,z*scale,0,0,0,kind);
  });
  return {data:data.subarray(0,vertices),indices:indices.subarray(0,n),offsets,
    sectors,props:new Float32Array(props),eye,horizon};
}

// Once the bottom of the frame reaches the horizon, only props with a
// vertex at eye level or above can appear. Group whole triangles by
// direction. The top of each box bounds all the tested clip planes.
function highProps(props){
  const bins=new Map();
  for(let k=0;k<props.length;k+=30){
    if(Math.max(props[k+1],props[k+11],props[k+21])<-.01)continue;
    const index=Math.floor(Math.atan2(props[k],props[k+2])*36/Math.PI);
    let box=bins.get(index);
    if(!box){
      box={left:1,right:-1,near:1,far:-1,top:-1};
      bins.set(index,box);
    }
    for(let j=k;j<k+30;j+=10){
      const x=props[j],y=props[j+1],z=props[j+2];
      // Positive scaling keeps each vertex on the same side of a clip plane.
      const scale=Math.max(1,Math.abs(x),Math.abs(y),Math.abs(z));
      box.left=Math.min(box.left,x/scale);box.right=Math.max(box.right,x/scale);
      box.near=Math.min(box.near,z/scale);box.far=Math.max(box.far,z/scale);
      box.top=Math.max(box.top,y/scale);
    }
  }
  const points=[];
  for(const {left,right,near,far,top} of bins.values())
    points.push(left,top,near,right,top,near,left,top,far,right,top,far);
  return new Float32Array(points);
}

const landVS=header+`
layout(location=0)in vec3 position;
layout(location=1)in vec3 normal;
layout(location=2)in vec4 material;
out vec3 point;
out vec3 norm;
out vec4 mat;
void main(){
  point=position; norm=normal; mat=material;
  gl_Position=project(position);
  // A logarithmic depth distribution keeps the remote fjords separable.
  gl_Position.z=(2.*log2(max(1.e-5,1.+gl_Position.w))/17.-1.)*gl_Position.w;
}`;
const landFS=header+`
in vec3 point;
in vec3 norm;
in vec4 mat;
out vec4 color;
uniform float eye;
float grain(vec2 p){
  return textureGrad(field,p/256.,dFdx(p)/256.,dFdy(p)/256.).r;
}
float rough(vec2 p){
  mat2 R=mat2(1.91,1.14,-1.14,1.91);
  float s=.47*grain(p); p=R*p;
  s+=.263*grain(p);p=R*p;
  s+=.151*grain(p);p=R*p;
  s+=.079*grain(p);p=R*p;
  return s+.037*grain(p);
}
void main(){
  vec3 P=point;
  float d=length(P),r=length(P.xz);
  float sea=P.y+eye+r*r/12742000.;
  vec3 N=normalize(norm);
  vec2 xz=P.xz+P.y*vec2(.47,.97);
  int kind=sea<.14&&r>300.?7:int(mat.w+.5);
  float road=mat.x,wet=mat.y,shoulder=mat.z;
  float mountain=smoothstep(72.,195.,sea);
  float ledge=1.-smoothstep(.48,.94,N.y);
  float n1=rough(xz*.093);
  float detail=rough(xz*2.46);
  float grit=grain(xz*42.1);
  float basalt=rough(vec2((P.x+P.z*.64)*.133,(P.y+.012*P.z+1.9*n1)*1.37));
  float fleck=grain(xz*15.);
  float grains=detail*.37+.29*fleck+.34*grit;
  float erosion=rough(xz*vec2(.23,.33));
  float gully=rough(vec2((P.x+.53*P.z)*.31+.47*detail,P.y*.081+erosion*.31));
  float shelf=smoothstep(.51,.77,basalt+.49*(gully-.5));
  float snowline=.35*n1+.36*erosion+.21*detail+.08*grains+.13*(N.y-.89)+mountain*.105;
  float cold=smoothstep(.48,.555,snowline-(.245-.18*shelf)*ledge-.215*road-.18*wet+.007*shoulder);
  vec3 snow=vec3(.043,.064,.093)*(.49+.91*grains);
  vec3 rock=vec3(.0032,.0049,.0076)*(.18+1.53*basalt*basalt+.31*grains+shelf*.7);
  vec3 turf=vec3(.0043,.0044,.0049)*(.32+1.25*grains+.35*erosion);
  float tyre=rough(vec2(P.x*.41,(P.z-.41*P.x)*3.7));
  vec3 gravel=vec3(.011,.013,.016)*(.13+2.4*grains*grains+.46*shoulder)*(.26+1.42*tyre);
  vec3 base=mix(turf,rock,clamp(.29+ledge+.56*mountain,0.,1.));
  base=mix(base,gravel,min(1.,road+shoulder*.59));
  if(kind==1){
    base=rock*1.37;
    cold=smoothstep(.64,.98,N.y+(detail-.55)*.96)*.76;
  }else if(kind>=2&&kind<=6){
    cold=0.;
    base=vec3(.0043,.0047,.0051)*(.46+.94*grains);
    if(kind==3)base*=2.7;
    if(kind==4)base=vec3(.0055,.0053,.0047)*(.48+.76*grains);
    if(kind==5)base*=.23;
    if(kind==6)base=vec3(.042,.028,.004);
  }
  vec3 L=mix(base,snow,cold);
  vec3 sunward=normalize(vec3(-.48,.38,.79));
  float illumination=.44+.64*max(0.,dot(N,sunward))+.22*max(0.,N.y);
  illumination*=.54+.76*n1+.32*(grains-.5);
  L*=illumination;
  float reflective=0.;
  if(wet>.1){
    float puddle=smoothstep(.33,.76,wet+grains*.27);
    L=mix(L,vec3(.009,.016,.024)*(.58+grit*.84),puddle);
    reflective=puddle;
  }
  if(kind==7){
    float swell=grain(vec2(r*.024,atan(P.x,P.z)*58.));
    L=vec3(.006,.0115,.018)*(.54+.85*swell);
    reflective=1.;
  }
  float fog=1.-exp(-d*(kind==7?.000025:.000015)-.072*smoothstep(60.,350.,d));
  vec3 air=vec3(.022,.032,.049);
  L=mix(L,air,fog);
  color=vec4(L,1.+.65*reflective);
}`;
class Landscape{
  constructor(r,terrain,aboveHorizon=false){
    this.r=r;
    const source=makeGround(terrain,aboveHorizon);
    this.eye=source.eye;
    this.offsets=source.offsets;
    this.grid=r.mesh(source.data,[3,3,4],source.indices);
    this.props=r.mesh(source.props,[3,3,4]);
    this.sectors=source.sectors;
    this.horizon=source.horizon;
    this.highProps=highProps(source.props);
    this.ranges=[];
    this.visible=false;
    this.cache=this.aa=null;
    this.u=r.program(landVS,landFS,'Vatnsnes');
    r.report('terrain '+this.grid.count/3+' triangles + '+this.props.count/3+' props; eye '+this.eye.toFixed(2)+'m');
  }
  release(){
    this.r.release(this.cache); this.r.release(this.aa);
    this.cache=this.aa=null;
  }
  trim(){
    if(!this.visible){this.release();return;}
    this.r.release(this.aa);
    this.aa=null;
  }
  resize(){
    this.release();
    this.visible=false;
    this.az=NaN;
  }
  allocate(){
    const r=this.r,{g,w,h}=r;
    this.cache??=r.target(w,h);
    const formats=[g.RGBA16F,g.DEPTH_COMPONENT24];
    if(this.samples===undefined){
      const samples=formats.map(f=>g.getInternalformatParameter(g.RENDERBUFFER,f,g.SAMPLES));
      this.samples=samples[0].find(v=>v<=4&&samples[1].includes(v))||0;
    }
    const count=this.samples;
    this.aa={fbo:g.createFramebuffer(),w,h,bytes:w*h*12*Math.max(count,1)};
    r.bind(this.aa);
    for(const f of formats){
      const rb=g.createRenderbuffer();
      g.bindRenderbuffer(g.RENDERBUFFER,rb);
      g.renderbufferStorageMultisample(g.RENDERBUFFER,count,f,w,h);
      g.framebufferRenderbuffer(g.FRAMEBUFFER,f===formats[0]?g.COLOR_ATTACHMENT0:g.DEPTH_ATTACHMENT,g.RENDERBUFFER,rb);
      this.aa[f===formats[0]?'color':'depth']=rb;
    }
    r.complete();
  }
  select(){
    const {params:p,basis:b,w,h}=this.r;
    const sx=b.slope*w/h,margin=1e-5*(1+sx);
    // For an upward view, the bottom and side clip inequalities from
    // project() increase with elevation. The upper plane does so only
    // near the zenith. Reject a line only if even its highest slope misses.
    const upper=b.slope*b.se-b.ce>1e-5;
    function outside(points,i){
      const x=points[i],y=points[i+1],z=points[i+2];
      const ahead=b.sa*x+b.ca*z,right=b.ca*x-b.sa*z;
      const depth=b.ce*ahead+b.se*y,up=b.ce*y-b.se*ahead;
      return (up+b.slope*depth < -1e-5 ? 1:0) |
             (sx*depth+right < -margin ? 2:0) |
             (sx*depth-right < -margin ? 4:0) |
             (upper&&b.slope*depth-up < -1e-5 ? 8:0);
    }
    const points=this.horizon,steps=points.length/3,per=steps/this.sectors;
    const all=Math.abs(p.alt)>40;
    const first=all?0:Math.floor(wrap(p.az-75)*this.sectors/360)*per;
    const count=all?steps:(Math.ceil(150*this.sectors/360)+1)*per;
    const ranges=this.ranges;
    ranges.length=0;
    let prev=p.alt>0?outside(points,3*first):0;
    for(let j=0;j<count;j++){
      const line=(first+j)%steps;
      const next=p.alt>0?outside(points,3*((line+1)%steps)):0;
      // Reject only when BOTH edges miss the SAME plane. Coalesce runs
      // in the original order, splitting at north to preserve index offsets.
      if(!(prev&next)){
        if(ranges[ranges.length-1]===line)ranges[ranges.length-1]++;
        else ranges.push(line,line+1);
      }
      prev=next;
    }
    this.drawProps=b.se-b.ce*b.slope<1e-5;
    if(!this.drawProps){
      const a=this.highProps;
      for(let i=0;i<a.length;i+=12){
        if(!(outside(a,i)&outside(a,i+3)&outside(a,i+6)&outside(a,i+9))){
          this.drawProps=true;break;
        }
      }
    }
    return this.drawProps||ranges.length>0;
  }
  draw(){
    const r=this.r, p=r.params, g=r.g;
    if(this.az!==p.az||this.alt!==p.alt){
      this.az=p.az;this.alt=p.alt;
      const visible=this.select();
      if(this.visible&&!visible)this.hiddenSince=performance.now();
      this.visible=visible;
    }else if(this.visible){
      // The resolved terrain is still valid. MSAA is needed only on a turn.
      if(this.aa&&performance.now()-this.lastResolve>30000)this.trim();
      return;
    }
    if(!this.visible){
      // Keep the targets across short glances up and back.
      if(this.cache&&performance.now()-this.hiddenSince>30000)this.release();
      return;
    }
    if(!this.aa)this.allocate();
    r.bind(this.aa); r.use(this.u);
    g.uniform1f(this.u.eye,this.eye);
    g.clearColor(0,0,0,0);g.clear(g.COLOR_BUFFER_BIT|g.DEPTH_BUFFER_BIT);
    g.enable(g.DEPTH_TEST);
    g.bindVertexArray(this.grid.vao);
    const offsets=this.offsets,part=this.grid.count/(this.horizon.length/3);
    for(let i=0;i<this.ranges.length;i+=2){
      const a=this.ranges[i],b=this.ranges[i+1];
      const start=offsets?offsets[a]:a*part,end=offsets?offsets[b]:b*part;
      if(end>start)g.drawElements(g.TRIANGLES,end-start,g.UNSIGNED_INT,start*4);
    }
    if(this.drawProps){
      g.bindVertexArray(this.props.vao);
      g.drawArrays(g.TRIANGLES,0,this.props.count);
    }
    g.disable(g.DEPTH_TEST);
    g.bindFramebuffer(g.DRAW_FRAMEBUFFER,this.cache.fbo);
    g.blitFramebuffer(0,0,r.w,r.h,0,0,r.w,r.h,g.COLOR_BUFFER_BIT,g.NEAREST);
    this.lastResolve=performance.now();
  }
}
