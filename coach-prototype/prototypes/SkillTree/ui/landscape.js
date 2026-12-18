// Draw once per resize. The same seed keeps stars and ridges in place.
function drawLandscape(canvas) {
  const w = canvas.clientWidth, h = canvas.clientHeight
  const scale = Math.min(2, window.devicePixelRatio)
  canvas.width = w * scale
  canvas.height = h * scale
  const c = canvas.getContext('2d')
  c.scale(scale, scale)
  let seed = 203
  const random = () => (seed = seed * 16807 % 2147483647) / 2147483647
  const sky = c.createLinearGradient(0,0,0,h)
  ;['#090f22','#101936','#19274e','#44488b','#9183bc'].forEach((color,i) =>
    sky.addColorStop([0,.46,.72,.9,1][i],color))
  c.fillStyle = sky
  c.fillRect(0,0,w,h)
  function halo(x,y,r,color) {
    const g = c.createRadialGradient(x,y,0,x,y,r)
    g.addColorStop(0,color)
    g.addColorStop(1,'transparent')
    c.fillStyle = g
    c.fillRect(x-r,y-r,2*r,2*r)
  }
  halo(.16*w,.42*h,.47*w,'#35338466')
  halo(.9*w,.42*h,.45*w,'#12608a44')
  halo(.45*w,.96*h,.4*w,'#ba87ec55')
  for(let i=0;i<w*h/670;i++){
    const x = random()*w, y=random()*h, r=.24+random()**4*1.06
    c.fillStyle='rgba(199,218,255,'+(.18+random()*.65)+')'
    c.beginPath()
    c.arc(x,y,r,0,Math.PI*2)
    c.fill()
    if(i%32===0){
      halo(x,y,8,'#979dff99')
      c.fillStyle='#dae1ff99'
      c.fillRect(x-.4,y-3,.8,6)
      c.fillRect(x-2.5,y-.4,5,.8)
    }
  }
  for(const [u,v,l] of [[.9,.11,84],[.13,.54,45],[.72,.07,34]]){
    const x=w*u, y=h*v, trail=c.createLinearGradient(x,y,x-l,y+l*.44)
    trail.addColorStop(0,'transparent')
    trail.addColorStop(1,'#cdd9ff99')
    c.strokeStyle=trail
    c.beginPath()
    c.moveTo(x,y)
    c.lineTo(x-l,y+l*.44)
    c.stroke()
    halo(x-l,y+l*.44,4,'#a5cdffbb')
  }
  // Midpoint displacement gives each mountain range a different silhouette.
  function ridge(points, color, noise) {
    function segment(x,y,a,b,d) {
      if(a-x<1.5) { c.lineTo(a,b); return }
      const mid=(x+a)*.5, height=(y+b)*.5+(random()-.5)*d
      segment(x,y,mid,height,d*.59)
      segment(mid,height,a,b,d*.59)
    }
    c.beginPath()
    c.moveTo(0,h)
    c.lineTo(0,h*points[0])
    const step=w/(points.length-1)
    for(let i=1;i<points.length;i++){
      segment((i-1)*step,h*points[i-1],i*step,h*points[i],noise*h)
    }
    c.lineTo(w,h)
    c.fillStyle=color
    c.fill()
  }
  ridge([.76,.79,.85,.81,.88,.91,.885,.83,.86,.79,.75],'#454f91',.065)
  ridge([.73,.82,.84,.89,.9,.935,.9,.89,.83,.77,.81],'#2b3971',.065)
  ridge([.78,.84,.88,.91,.95,.94,.925,.9,.88,.82,.78],'#1c2955',.05)
  ridge([.82,.89,.9,.95,.96,.97,.945,.93,.9,.87,.8],'#111c3b',.05)
  ridge([.87,.9,.945,.97,.99,.98,.96,.95,.91,.9,.86],'#0b1229',.035)
}
