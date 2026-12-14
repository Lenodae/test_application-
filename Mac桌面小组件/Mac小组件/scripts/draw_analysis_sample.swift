import AppKit
let root = URL(fileURLWithPath: FileManager.default.currentDirectoryPath)
let folder = root.appendingPathComponent("output/分析验证-2026-12-06")
let result = try JSONSerialization.jsonObject(with: Data(contentsOf: folder.appendingPathComponent("results.json"))) as! [String: Any]
let forecast = (result["forecast"] as! [String:Any])["states"] as! [String:[String:Any]]
let distribution = result["distribution"] as! [String:Any]
let energy = result["energy"] as! [String:Any]
let width = 1440, height = 1160
let bitmap = NSBitmapImageRep(bitmapDataPlanes:nil,pixelsWide:width,pixelsHigh:height,bitsPerSample:8,samplesPerPixel:4,hasAlpha:true,isPlanar:false,colorSpaceName:.deviceRGB,bytesPerRow:0,bitsPerPixel:0)!
let graphics = NSGraphicsContext(bitmapImageRep:bitmap)!
NSGraphicsContext.saveGraphicsState()
let cg = graphics.cgContext
cg.translateBy(x:0,y:CGFloat(height)); cg.scaleBy(x:1,y:-1)
NSGraphicsContext.current = NSGraphicsContext(cgContext:cg,flipped:true)
func color(_ hex:UInt32)->NSColor {NSColor(srgbRed:CGFloat((hex>>16)&255)/255,green:CGFloat((hex>>8)&255)/255,blue:CGFloat(hex&255)/255,alpha:1)}
let ink=color(0x20322E), muted=color(0x61736D), teal=color(0x3D8C79), blue=color(0x779BC0)
func box(_ x:CGFloat,_ y:CGFloat,_ w:CGFloat,_ h:CGFloat,_ fill:NSColor,_ radius:CGFloat=0){fill.setFill(); NSBezierPath(roundedRect:NSRect(x:x,y:y,width:w,height:h),xRadius:radius,yRadius:radius).fill()}
func text(_ s:String,_ x:CGFloat,_ y:CGFloat,_ size:CGFloat=22,_ tint:NSColor?=nil,_ bold:Bool=false,_ w:CGFloat=1300){(s as NSString).draw(in:NSRect(x:x,y:y,width:w,height:90),withAttributes:[.font:NSFont.systemFont(ofSize:size,weight:bold ? .semibold:.regular),.foregroundColor:tint ?? ink])}
box(0,0,CGFloat(width),CGFloat(height),color(0xF3F5F0))
text("留白 · 后台分析实测",60,42,38,nil,true)
text("模拟数据验证  /  当前程序 1.35  /  固定分析时点：2026-12-06 20:00 上海",60,99,20,muted)
box(60,148,1320,100,color(0xE1EDE4),18)
text("8 项手算核对通过",85,168,26,teal,true)
text("14 条日样本 · 14 段计时 · 7 次时段自评 · 7 天精力记录",85,210,20,muted)
box(60,275,640,390,.white,20); box(725,275,655,390,.white,20)
text("01  每日专注用时参考",85,300,26,nil,true)
text("每种状态 3 天合格样本，独立计算",85,341,19,muted)
let keys=["green","orange","yellow","red"],labels=["浅绿","亮绿","黄色","红色"],colors=[color(0xA6C98A),color(0x58A46E),color(0xD8B750),color(0xCC8077)]
for i in 0..<4 {let v=forecast[keys[i]]!["minutes"] as! Double;let y=CGFloat(389+i*53); text(labels[i],85,y,22);box(161,y+5,CGFloat(v)*2.65,25,colors[i],6);text("\(Int(v)) 分钟",171+CGFloat(v)*2.65,y,21,nil,true,140)}
text("打断 / 额度用尽的 2 条记录被排除；2 天样本不出预测。",85,617,17,muted,false,590)
text("02  一周精力自评",750,300,26,nil,true)
text("每日等权；中位感受：\(energy["medianLabel"]!)",750,341,19,muted)
let feelings=energy["distribution"] as! [[String:Any]]
for (i,row) in feelings.enumerated(){let n=row["days"] as! Int;let y=CGFloat(389+i*53);text(row["label"] as! String,750,y,22);box(878,y+5,CGFloat(n)*78,25,[color(0x6BAA8A),teal,color(0xCDAE70),color(0xC58578)][i],6);text("\(n) 天",890+CGFloat(n)*78,y,21,nil,true,100)}
text("睡眠中位数：\(energy["medianSleepHours"]!) 小时；描述自评，不推断因果。",750,617,17,muted,false,600)
box(60,690,1320,355,.white,20)
text("03  专注时间分布",85,714,26,nil,true)
let total=(distribution["totalSeconds"] as! Double)/60,mac=(distribution["macSeconds"] as! Double)/60,manual=(distribution["manualSeconds"] as! Double)/60
text("近 7 天共 \(Int(total)) 分钟 = 自动计时 \(Int(mac)) + 手工补记 \(Int(manual))",85,754,20,muted)
let hours=distribution["hours"] as! [[String:Any]]
let base:CGFloat=961, scale:CGFloat=0.31, start:CGFloat=146, step:CGFloat=47
for tick in [0,210,420]{let y=base-CGFloat(tick)*scale;box(start-8,y,1130,1,color(0xE7ECE8));text("\(tick)",87,y-13,16,muted,false,60)}
text("分钟",87,796,16,muted)
for h in 0..<24 {let row=hours[h];let a=(row["macSeconds"] as! Double)/60,b=(row["manualSeconds"] as! Double)/60;let x=start+CGFloat(h)*step;box(x,base-CGFloat(a)*scale,30,CGFloat(a)*scale,teal,3);box(x,base-CGFloat(a+b)*scale,30,CGFloat(b)*scale,blue,3);text(String(format:"%02d",h),x+2,970,15,muted,false,45);if a+b>0{text("\(Int(a+b))",x-4,base-CGFloat(a+b)*scale-29,18,nil,true,60)}}
box(1050,727,16,16,teal,3);text("自动",1074,722,17,muted,false,70);box(1160,727,16,16,blue,3);text("补记",1184,722,17,muted,false,90)
text("9:30–11:00 每天 90 分钟；14:00–14:30 每天补记 30 分钟。跨小时拆分与手算一致。",85,1007,18,muted)
text("图中数值直接读取本次程序输出；全部为模拟数据，不代表你的个人状态。",60,1073,21,ink)
text("实现规则已核对；预测是否适合长期使用，仍需真实记录与后续验证。",60,1110,19,muted)
NSGraphicsContext.restoreGraphicsState()
let target=root.appendingPathComponent("素材库/分析验证/留白-1.35-后台分析实测-2026-12-06.png")
try bitmap.representation(using:.png,properties:[:])!.write(to:target)
print(target.path)
