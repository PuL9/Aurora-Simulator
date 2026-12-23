'use strict';
// Equatorial coordinates of date, in a local east/up/north frame. Proper motions
// in the KPNO BSC5 table are arcseconds/year, mu_alpha already includes cos(dec).
const D=Math.PI/180, TAU=Math.PI*2;
const LAT=65.6773519805793, LON=-20.676458453358073;
const sind=x=>Math.sin(x*D), cosd=x=>Math.cos(x*D);
const clamp=(x,a,b)=>Math.max(a,Math.min(b,x));
const wrap=a=>(a%360+360)%360;

function sidereal(ms){
  const t=ms/86400000-10957.5, c=t/36525;
  return wrap(280.46061837+360.98564736629*t+0.000387933*c*c-c*c*c/38710000+LON);
}
// Apply inverse precession to the direction of date before using the ICRS Galactic basis.
function toJ2000(ms) {
  const t=(ms/86400000-10957.5)/36525;
  const a=(2306.2181*t+.30188*t*t+.017998*t*t*t)/3600;
  const b=(2004.3109*t-.42665*t*t-.041833*t*t*t)/3600;
  const c=(2306.2181*t+1.09468*t*t+.018203*t*t*t)/3600;
  const A=cosd(a),B=cosd(b),C=cosd(c),sa=sind(a),sb=sind(b),sc=sind(c);
  return new Float32Array([C*B*A-sc*sa,-C*B*sa-sc*A,-C*sb,
    sc*B*A+C*sa,-sc*B*sa+C*A,-sc*sb,sb*A,-sb*sa,B]);
}
function brightStars(bytes,ms){
  if (bytes.byteLength!==9096*16) throw Error('Could not read the BSC5 catalog');
  const v=new DataView(bytes), out=new Float32Array(9096*7);
  const years=(ms/86400000-10957.5)/365.25,t=years/100;
  const zeta=(2306.2181*t+.30188*t*t+.017998*t*t*t)/3600;
  const z=(2306.2181*t+1.09468*t*t+.018203*t*t*t)/3600;
  const th=(2004.3109*t-.42665*t*t-.041833*t*t*t)/3600;
  for(let i=0;i<9096;i++){
    let o=i*16,ra=v.getInt32(o,true)/1e5,de=v.getInt32(o+4,true)/1e5;
    const mag=v.getInt16(o+8,true)/100,bv=v.getInt16(o+10,true)/100;
    ra+=years*v.getInt16(o+12,true)/3600000/Math.max(.001,cosd(de));
    de+=years*v.getInt16(o+14,true)/3600000;
    const a=cosd(de)*sind(ra+zeta),b=cosd(th)*cosd(de)*cosd(ra+zeta)-sind(th)*sind(de);
    const c=sind(th)*cosd(de)*cosd(ra+zeta)+cosd(th)*sind(de);
    const r=clamp(1+.59*(bv-.43),.65,1.65),g=1-Math.max(0,bv-.72)*.16;
    const blue=clamp(1.3-.61*bv,.38,1.6);
    out.set([b*cosd(z)-a*sind(z),b*sind(z)+a*cosd(z),c,r,g,blue,mag],7*i);
  }
  return out;
}

const header=`#version 300 es
precision highp float;
precision highp sampler2D;
uniform vec3 rightV,upV,lookV;
uniform vec2 slope,res;
uniform float kp,t,lst;
uniform sampler2D field;
const float tau=6.2831853072;
const float pi=3.14159265;
const float cosLat=0.4118752;
const float sinLat=0.9112403;
vec4 project(vec3 p) {
  float z=dot(p,lookV);
  return vec4(dot(p,rightV)/slope.x,dot(p,upV)/slope.y,z-0.080,z);
}
vec3 ray(vec2 pos){return normalize(lookV+rightV*pos.x*slope.x+upV*pos.y*slope.y);}
float sat(float x){return clamp(x,0.,1.);}
float wave(float x){return 0.5+0.5*sin(x);}
float n(vec2 p){return textureLod(field,(p+.5)/256.,0.).x;}
float fBm(vec2 q){
  mat2 R=mat2(1.77,1.12,-1.12,1.77);
  float a=0.52*n(q); q=R*q;
  a+=0.255*n(q); q=R*q;
  a+=0.128*n(q); q=R*q;
  a+=0.064*n(q); q=R*q;
  return a+0.033*n(q);
}
vec3 toEquatorial(vec3 s){
  float h=s.y*cosLat-s.z*sinLat;
  return vec3(h*cos(lst)-s.x*sin(lst),h*sin(lst)+s.x*cos(lst),s.y*sinLat+s.z*cosLat);
}
vec3 fromEquatorial(vec3 v){
  float a=v.x*cos(lst)+v.y*sin(lst);
  return vec3(v.y*cos(lst)-v.x*sin(lst),a*cosLat+v.z*sinLat,v.z*cosLat-a*sinLat);
}
`.replace('0.4118752',cosd(LAT).toFixed(9)).replace('0.9112403',sind(LAT).toFixed(9));
const quadVS=header+`
out vec2 uv;
void main(){
  vec2 c=vec2(float((gl_VertexID<<1)&2),float(gl_VertexID&2));
  uv=c;gl_Position=vec4(c*2.-1.,0.,1.);
}`;
const nightFS=header+`
uniform mat3 j2000;
uniform vec4 polar; // fixed bearing, slow drift, live low-activity intensity
in vec2 uv; out vec4 color;
void main(){
  vec3 w=ray(uv*2.-1.);
  float y=max(0.,w.y);
  float air=exp(-y*6.0),ext=smoothstep(0.,.35,y);
  vec3 L=mix(vec3(.00115,.00285,.0078),vec3(.00039,.00095,.0036),smoothstep(.08,.96,y));
  L+=vec3(.009,.016,.026)*air+vec3(.018,.0141,.011)*exp(-y*27.);
  L+=vec3(.0023,.0043,.0066)*exp(-y*10.)*(.2+.8*wave(8.7*w.x+3.2*w.z));
  if(y>.00001){
    vec3 e=j2000*toEquatorial(w);
    // Galactic north and centre, ICRS. Only diffuse starlight is procedural.
    vec3 g=vec3(dot(e,vec3(-.054876,-.873437,-.483835)),
      dot(e,vec3(.494109,-.444830,.746982)),dot(e,vec3(-.867666,-.198076,.455984)));
    float weight=exp(-24.*g.z*g.z);
    if(weight>.003){
      vec2 pos=g.xy*8.3+g.zz*vec2(2.7,12.4);
      float cloud=fBm(pos+fBm(pos*2.15)*1.2);
      float dust=smoothstep(.28,.68,fBm(pos*4.8))*exp(-155.*pow(abs(g.z+.021),2.));
      float fil=n(pos*96.);
      vec3 disk=vec3(.0086,.0093,.0125)*weight*(.43+.88*wave(g.x*2.))
        *(cloud*cloud*2.65+.28*fil)*(1.-.79*dust);
      L+=disk*ext;
    }
    L+=vec3(.00036,.0012,.0009)*(1.-ext)*(.38+.62*n(w.xz*2.+.86));
    // Occasionally a diffuse, almost colourless arc is visible even on a
    // quiet night in Iceland. Its slow motion fits the existing sky cache.
    if(polar.w>0. && dot(w.xz,polar.xy)>.70){
      float x=dot(w.xz,vec2(polar.y,-polar.x));
      float a=x-.11*sin(polar.z);
      float line=.245-.12*x*x+.018*sin(6.*x+polar.z);
      float z=(y-line)*(y<line?36.:11.);
      float glow=exp(-z*z-11.*a*a)*smoothstep(.70,.81,dot(w.xz,polar.xy));
      L+=vec3(.43,1.,.69)*polar.w*glow;
    }
  }
  // The camera exposes for the bright curtains during a strong display.
  L*=mix(vec3(1.),vec3(.52,.44,.24),smoothstep(3.9,7.6,kp));
  color=vec4(L,1.);
}`;
const starVS=header+`
layout(location=0)in vec3 inStar;
layout(location=1)in vec4 tempMag;
out vec3 flux;out float radius;
void main(){
  vec3 s=fromEquatorial(inStar);
  float y=s.y;
  if(y<0. || dot(lookV,s)<.23){gl_Position=vec4(3.,3.,3.,1.);gl_PointSize=1.;flux=vec3(0.);radius=0.;return;}
  float alt=degrees(atan(y,length(s.xz)));
  float refraction=.0169/tan(radians(alt+10.3/(alt+5.11)));
  float h=radians(alt+max(0.,refraction));
  s.xz*=cos(h)/max(length(s.xz),1.e-7);
  s.y=sin(h);
  gl_Position=project(s*100.0);
  float m=tempMag.w;
  float airmass=1./(max(.001,y)+.50572*pow(alt+6.07995,-1.6364));
  float fade=exp(-.132*(airmass-1.));
  float scale=clamp(pow(res.y/540.,.6),.95,2.4);
  float twinkle=(.012+.085*exp(-y*6.))*
    (sin(float(gl_VertexID)*74.11+t*4.35)+sin(float(gl_VertexID)*81.81+t*(5.+inStar.x*3.)));
  flux=tempMag.rgb*vec3(1.+.25*(1.-fade),1.,.93+.07*fade)*
    (1.+twinkle)*fade*min(12.0,.073*exp2((5.6-m)*1.04));
  flux*=mix(1.,.52,smoothstep(3.9,7.6,kp));
  radius=clamp(.49+(.092*(5.8-m)),.43,1.32)*scale;
  gl_PointSize=ceil(6.2*radius+1.);
  radius=gl_PointSize/radius;
}`;
const starFS=header+`
in vec3 flux;in float radius;out vec4 color;
void main(){
  vec2 d=(gl_PointCoord-.5)*radius;
  float k=dot(d,d);
  color=vec4(flux*(exp(-1.72*k)+.020*exp(-.31*k)),0.);
}`;
