'use strict';
// Local frame in metres. Approximate alignments adapted from OpenStreetMap
// ways 172996734 and 202393127, © OpenStreetMap contributors, ODbL 1.0.
// https://www.openstreetmap.org/copyright
// Grade fitted to the local ÍslandsDEM profile (Náttúrufræðistofnun, CC BY 4.0).
// Small-scale drainage, track wear, rocks, posts and vegetation are reconstructed.
const Road=(()=>{
  const mix=(a,b,t)=>a*(1-t)+b*t;
  const ease=t=>t*t*(3-2*t);
  function fade(a,b,t){return t<=a?0:t>=b?1:ease((t-a)/(b-a));}
  function hash(x,z){
    let a=Math.imul(x,0x1f1f1f1f)^Math.imul(z,0x6ac690c5)^0x6785;
    a=Math.imul(a^(a>>>16),0x45d9f3b);
    a=Math.imul(a^(a>>>16),0x45d9f3b);
    return (a^(a>>>16))/2147483648;
  }
  function noise(x,z){
    const i=Math.floor(x),j=Math.floor(z),u=ease(x-i),v=ease(z-j);
    return mix(mix(hash(i,j),hash(i+1,j),u),mix(hash(i,j+1),hash(i+1,j+1),u),v);
  }

  // Both roads are monotone eastwards around this junction. Interpolate
  // their northing and grade with a cubic spline, then cache 25 cm stations.
  function alignment(points){
    const left=points[0][0],right=points[points.length-1][0];
    const s=new Float32Array((4*(right-left)+1)*3);
    let i=0;
    for(let n=0;n<s.length;n+=3){
      const x=left+n/12;
      while(points[i+1][0]<x) i++;
      const a=points[Math.max(0,i-1)],b=points[i],c=points[i+1],d=points[Math.min(points.length-1,i+2)];
      const h=c[0]-b[0],u=(x-b[0])/h;
      for(let j=1;j<=2;j++){
        const k0=h*(c[j]-a[j])/(c[0]-a[0]),k1=h*(d[j]-b[j])/(d[0]-b[0]);
        s[n+j-1]=mix(b[j],c[j],ease(u))+u*(1-u)*((1-u)*k0-u*k1);
      }
    }
    for(let k=0;k<s.length;k+=3){
      const a=Math.max(0,k-3),b=Math.min(s.length-3,k+3);
      const slope=(s[b]-s[a])*12/(b-a);
      s[k+2]=1/Math.sqrt(1+slope*slope);
    }
    return x=>{
      const q=Math.max(0,Math.min((s.length-3)/3,4*(x-left)));
      const a=3*Math.floor(q),b=Math.min(s.length-3,a+3),u=q-a/3;
      return [mix(s[a],s[b],u),mix(s[a+1],s[b+1],u),mix(s[a+2],s[b+2],u)];
    };
  }
  // [east, north, road crown above the origin]. 711 bends right towards the pass.
  const main=alignment([
    [-304,-152,.95],[-241,-138,2.02],[-203,-124,2.15],[-168,-105,2.22],[-109,-68,1.33],
    [-49.6,-28.1,.48],[-28.5,-14.7,.08],[-11.35,-4.44,.018],[-3.52,-.31,.021],
    [8.2,5.12,-.11],[18.1,9.74,-.16],[25.6,12.3,-.19],[44.4,18.7,-.34],
    [58,22.3,-.65],[78,25.6,-1.13],[93,26.7,-1.51],[118,25.4,-2.16],
    [138,22.4,-2.57],[166,17,-3.37],[191,7.45,-4.21],[242,-18.6,-5.67],[326,-69,-6.71]
  ]);
  const spur=alignment([
    [-4,0,0],[3.24,-5.26,-.06],[5.71,-7.21,-.07],[10.95,-9.01,-.02],
    [17.24,-9.68,.1],[26.67,-11.77,.87],[56,-28.6,1.79],
    [121,-64.6,1.29],[200,-158,4.73],[251,-242,4.41]
  ]);
  let datum=0;
  // Returns [height relative to camera ground, gravel, standing water, loose gravel].
  // DEM input is already centred, before the renderer applies the eye height.
  function surface(x,z,dem){
    const distance=Math.max(Math.abs(x),Math.abs(z));
    const outer=x>0?326:304;
    if(distance>=outer) return [dem??0,0,0,0];
    const [north,grade,cross]=main(x);
    const side=(z-north)*cross,offset=Math.abs(side);
    const [branch,rise,normal]=spur(x);
    const away=Math.abs((z-branch)*normal);
    const low=noise(x*.12,z*.12),m=noise(x*.73,z*.73),fine=noise(x*3.9,z*3.9);
    const margin=offset+.092*m+.055*fine+.07*low;
    const edge=1-fade(2.83,3.42,margin);
    const shoulder=(1-fade(3.32,4.16,margin))*fade(2.56,3.19,margin);
    const junction=1-fade(0,10,x);
    const lane=away+.085*m+.047*fine, rut=Math.abs(lane-.79);
    const branchWidth=1.34+1.45*junction;
    const branchExtent=fade(-4,-1,x)*(1-fade(170,234,x));
    const track=branchExtent*(1-fade(branchWidth-.15,branchWidth+.51,lane));
    const wear=1-fade(.1,.49,rut);
    const loose=track*(.16+.57*wear+.23*junction+.06*m);
    const fields=dem??(grade-.048*side-.85*fade(3,10,side)+.018*Math.max(0,-side-10));
    const hummock=.18*low+.119*m+.053*fine+.09*noise(x*.24+17,z*.3);
    let y=fields+hummock*(1-fade(86,164,distance));
    let wet=0;
    if(side>8&&side<25){
      // Pasture drainage. Shallow irregular pools alternate with grassy banks.
      const ditch=side-15.4-1.39*noise(x*.12,2)-.38*m-.12*fine;
      const bank=1-fade(1.3,3.8,Math.abs(ditch));
      const channel=1-fade(.48,1.47,Math.abs(ditch)+.41*low+.18*fine);
      const pool=1-fade(.28,.76,Math.abs(noise(x*.095,3)));
      const local=1-fade(16,35,Math.abs(x));
      const level=mix(fields-.16,-2.47,local);
      wet=channel*pool;
      y=mix(y,level+.15+.091*m+.096*low,bank);
      y=mix(y,level,wet);
    }
    if(side< -3&&side> -14){
      const dip=fade(3.3,5.21,margin)*(1-fade(6.17,9.66,margin));
      const pools=1-fade(.21,.69,Math.abs(noise(.18*x,.46*z))+.31*fine+.2);
      y=mix(y,grade-.36+.12*m+.11*low,dip);
      wet=dip*pools*(1-track);
    }
    const trough=1-fade(.09,.39,Math.min(Math.abs(margin-.64),Math.abs(margin-2.18)));
    const blend=1-fade(3.4,side>0?8.25:5.6,margin);
    const bed=grade-.021*offset-.028*trough+.009*fine+.007*m-.13*shoulder;
    // Away from the junction, keep the pasture's true slope all the way
    // across the ruts. This avoids cutting a sharp ledge into rough DEM cells.
    const wheelBed=mix(rise,fields,fade(12,42,x));
    const verge=branchExtent*(1-fade(branchWidth-.18,branchWidth+1.55,lane));
    y=mix(y,wheelBed-.091*wear+.038*m+.025*fine+.08*low,verge);
    y=mix(y,bed,blend);
    const detail=1-fade(outer-46,outer,distance);
    return [mix(dem??0,y-datum,detail),detail*Math.max(edge,Math.min(1,loose)),
      detail*wet,detail*Math.max(shoulder*(1-track),.42*loose*(1-edge))];
  }
  datum=surface(0,0,0)[0];

  function build(ground,triangle){
    // Deterministic sequences keep silhouettes and placements stable on context recovery.
    let state=795079;
    function rnd(){
      state^=state<<13; state^=state>>>17; state^=state<<5;
      return (state>>>0)/4294967296;
    }
    const span=(a,b)=>mix(a,b,rnd()),tau=2*Math.PI;
    function quad(a,b,c,d,mat){
      triangle(a,b,c,mat); triangle(a,c,d,mat);
    }
    function post(x,z,height,r,mat,leanX,leanZ,mark=false){
      const y=ground(x,z),angle=span(0,.4);
      let ring;
      function level(t,scale,color){
        const next=[];
        for(let k=0;k<4;k++){
          const a=angle+k*tau/4;
          const chip=(!mark&&t===1) ? .022*hash(k,Math.round(x*100)):0;
          next.push([x+leanX*t+Math.cos(a)*r*scale,y+t*height+chip,z+leanZ*t+Math.sin(a)*r*scale]);
        }
        if(ring)for(let j=0;j<4;j++){
          const k=(j+1)%4;
          quad(ring[j],next[j],next[k],ring[k],color);
        }
        ring=next;
      }
      level(-.45,1.09,mat);
      if(mark){level(.75,1,mat);level(.94,1,5);}
      else level(.925,.96,mat);
      level(1,mark ? .92:.79,mat);
      quad(ring[0],ring[3],ring[2],ring[1],mat);
      return [x+leanX,y+height,z+leanZ];
    }
    // Wind-beaten sheep fence. The strands hang a little between the posts.
    let previous;
    for(let x=-149;x<155;x+=span(3.1,4.65)){
      const [z,,k]=main(x);
      const north=z+(20.4+2.4*noise(x*.032,9)+span(-.21,.21))/k;
      const top=post(x,north,span(1.03,1.29),span(.058,.098),2,span(-.15,.16),span(-.08,.23));
      if(previous && Math.abs(x)<75){
        const [a,b,c]=previous,[u,v,w]=top;
        for(const h of [.105,.452,.813]){
          const sag=span(.036,.101);
          const r=.014,segments=Math.abs(x)<42?5:2;
          let start=[a,b-h,c];
          for(let i=1;i<=segments;i++){
            const t=i/segments;
            const end=[mix(a,u,t),mix(b,v,t)-h-4*t*(1-t)*sag,mix(c,w,t)];
            quad(start,[start[0],start[1]+r,start[2]],[end[0],end[1]+r,end[2]],end,5);
            start=end;
          }
        }
      }
      previous=top;
    }
    // Slender Icelandic roadside delineators, dark reflective strip near the head.
    for(const x of [-173,-136,-99,-65,-34,-5.03,30.8,69,102,135,167]){
      for(const sign of [-1,1]){
        if(x===-5.03&&sign<0) continue;
        const [z,,k]=main(x);
        post(x,z+sign*3.54/k,span(1.02,1.19),.069,6,span(-.034,.054),.016,true);
      }
    }

    // Reuse the topology of a geodesic shell. Shape, bedding and erosion
    // belong to each stone individually. LOD is fixed for the standing observer.
    function shell(){
      const vertices=[[0,1,0]],faces=[];
      for(let k=0;k<10;k++){
        const a=(k+.5*(k>=5))*tau/5;
        vertices.push([2*Math.cos(a)/Math.sqrt(5),(k<5?1:-1)/Math.sqrt(5),2*Math.sin(a)/Math.sqrt(5)]);
      }
      vertices.push([0,-1,0]);
      for(let j=0;j<5;j++){
        const i=(j+1)%5;
        faces.push([0,i+1,j+1],[j+1,i+1,j+6],[i+1,i+6,j+6],[11,j+6,i+6]);
      }
      return {vertices,faces};
    }
    function split(source){
      const vertices=source.vertices.slice(),faces=[],edges=new Map();
      function middle(i,j){
        const key=Math.min(i,j)*1024+Math.max(i,j);
        if(edges.has(key))return edges.get(key);
        const p=vertices[i].map((x,k)=>x+vertices[j][k]);
        const length=Math.hypot(...p),index=vertices.length;
        vertices.push(p.map(x=>x/length));
        edges.set(key,index);
        return index;
      }
      for(const [i,j,k] of source.faces){
        const a=middle(i,j),b=middle(j,k),c=middle(k,i);
        faces.push([i,a,c],[a,j,b],[c,b,k],[a,b,c]);
      }
      return {vertices,faces};
    }
    const coarse=shell(),medium=split(coarse),fine=split(medium);

    // Flattened chips and water-rounded verge gravel. Their lids are
    // irregular inclined polygons, with the low sides buried in the bank.
    function chip(x,y,z,r){
      const n=rnd()<.59?5:6,foot=[],cap=[];
      const a=span(0,tau),ca=Math.cos(a),sa=Math.sin(a);
      const h=r*span(.26,.61),sz=r*span(.52,1.05);
      const skew=span(-.29,.24),tilt=span(-.36,.36),cover=span(.36,.71);
      for(let j=0;j<n;j++){
        const angle=(j+span(-.21,.21))*tau/n;
        const width=span(.81,1.21),u=Math.cos(angle),v=Math.sin(angle);
        const dx=width*(r*u*ca-sz*v*sa),dz=width*(r*u*sa+sz*v*ca);
        const t=cover*span(.79,1.25);
        foot.push([x+dx,y-r*.29,z+dz]);
        cap.push([x+dx*t+r*skew*ca,y+h*(span(.78,1.09)+tilt*u),z+dz*t+r*skew*sa]);
      }
      for(let i=0;i<n;i++){
        const j=(i+1)%n;
        quad(foot[i],cap[i],cap[j],foot[j],1);
        if(i>0&&j)triangle(cap[0],cap[j],cap[i],1);
      }
    }

    function stone(x,z,radius){
      const [,road,wet,shoulder]=surface(x,z);
      if(road>.39 || (radius>.13&&shoulder>.17) || wet>.4) return;
      const y=ground(x,z),extent=403*radius/Math.hypot(x,z);
      if(radius<.107 && extent<5.9){chip(x,y,z,radius);return;}
      const mesh=extent>13?fine:extent>3.8?medium:coarse;
      const az=span(0,tau),ca=Math.cos(az),sa=Math.sin(az);
      const angle=span(.23,1.32),ct=Math.cos(angle),st=Math.sin(angle);
      const h=radius*span(.53,1.16),width=radius*span(.56,1.16);
      const slope=span(-.48,.39),cant=span(-.23,.4),cut=span(.63,.97);
      const off=span(-.5,.5),rough=span(.052,.155),stretch=span(.07,.31);
      const fissure=span(.14,.36),lean=span(-.34,.4),seed=span(-120,120);
      const points=mesh.vertices.map(([u,v,w])=>{
        // Oblique fracture planes truncate a battered ellipsoid. A seam cuts
        // across the upper faces, broadening into an eroded notch at the rim.
        const a=u,b=v*ct-w*st,c=v*st+w*ct;
        const edge=Math.max(1,(b+a*slope+c*cant)/cut,(a-b*.32+c*.21)/.79,(-a+b*.23-c*.36)/.88);
        const seam=Math.max(0,1-Math.abs(a-off-.21*c+noise(c*2,seed)*.13)/.25);
        const wear=rough*(noise(2.9*a+seed,2.4*c+1.3*b)+span(-.47,.47));
        const scale=(1+wear-seam*seam*fissure*Math.max(0,b+.07))/edge;
        const e=(a*scale+b*lean+stretch*a*c)*radius;
        const s=(c*scale+stretch*b*c)*width;
        return [x+ca*e-sa*s,y+h*(b*scale+.08*a*c-.055),z+sa*e+ca*s];
      });
      for(const [a,b,c] of mesh.faces)triangle(points[a],points[b],points[c],1);
      // Broken fragments gather at the toe, mainly on one side.
      if(radius>.44){
        const count=2+Math.floor(5*rnd());
        for(let j=0;j<count;j++){
          const a=az+span(-1.5,1.66),d=radius*span(.82,1.61);
          const u=x+d*Math.cos(a),v=z+d*Math.sin(a);
          if(surface(u,v)[1]<.26)chip(u,ground(u,v),v,radius*span(.068,.29));
        }
      }
    }
    // Outcrops south of the junction and smaller erratics in the wet fields.
    for(const [x,z,r] of [
      [-16,-17,1.17],[-5.2,-14,.86],[.9,-20,1.63],[14,-22,1.79],[38,-37,1.82],
      [-38,-48,2.14],[-53,-68,2.61],[19,-39,2.17],[76,-26,1.42],[-48,4,.86],
      [-22,9,.57],[-5,28,.49],[13,35,.71],[37,31,.48],[56,13,.81],[-26,-3,.54]
    ]){
      stone(x,z,r);
      for(let k=0;k<19;k++){
        const a=tau*rnd(),d=r*span(.89,4.8);
        stone(x+d*Math.cos(a),z+d*Math.sin(a),r*span(.09,.78));
      }
    }
    for(let i=0;i<370;i++){
      const a=tau*rnd(),d=span(5,59),r=span(.046,.36);
      stone(d*Math.cos(a),d*Math.sin(a),r);
    }
    for(let i=0;i<860;i++){
      const x=span(-18,20),[z,,k]=main(x),d=(rnd()<.5?-1:1)*span(3.13,5.8);
      stone(x,z+d/k,span(.027,.096));
    }
    // Sparse bent blades grouped in tussocks near the ditch and on both verges.
    for(let i=0;i<415;i++){
      const x=span(-27,29),[n,,k]=main(x);
      const z=n+(rnd()<.61?1:-1)*span(3.65,16)/k;
      for(let j=0;j<5;j++){
        const a=x+span(-.67,.67),b=z+span(-.71,.71);
        const [,road,wet,shoulder]=surface(a,b);
        if(road>.19||wet>.32||shoulder>.28) continue;
        const y=ground(a,b)-.052, height=span(.118,.343);
        for(let t=0;t<6;t++){
          const u=span(-.09,.09),v=span(-.081,.081),w=span(.005,.014);
          const h=height*span(.69,1.23),wind=.22+.39*noise(a*.78,b*.32);
          const left=[a+u-w,y,b+v],right=[a+u+w,y,b+v+w];
          const tip=[a+2.1*u+wind*h,y+.91*h,b+1.96*v-.26*h];
          if(a*a+b*b<16*16){
            const cx=a+1.34*u+.23*wind*h,cy=y+.59*h,cz=b+1.38*v-.067*h;
            const knee=[cx-.51*w,cy,cz],edge=[cx+.56*w,cy,cz+w*.57];
            quad(left,right,edge,knee,4);
            triangle(knee,edge,tip,4);
          }else triangle(left,right,tip,4);
        }
      }
    }
  }
  return {surface,build};
})();
