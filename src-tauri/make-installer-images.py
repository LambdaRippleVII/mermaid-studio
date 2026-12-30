from PIL import Image, ImageDraw
for name, size in [("installer-header.bmp", (150,57)), ("installer-sidebar.bmp", (164,314))]:
    w,h=size
    im=Image.new("RGB",size,(18,47,58))
    d=ImageDraw.Draw(im)
    for y in range(h):
        d.line((0,y,w,y),fill=(int(23-13*y/h),int(42+28*y/h),int(68-1*y/h)))
    if w==150:
        d.line((13,17,38,17,52,39),fill=(158,231,214),width=3)
        d.ellipse((8,12,18,22),fill=(8,122,114))
        d.ellipse((47,34,57,44),fill=(8,122,114))
        d.text((68,13),"MERMAID",fill="white")
        d.text((68,31),"STUDIO",fill=(158,231,214))
    else:
        d.line((48,78,112,78,112,146,62,146,62,210),fill=(158,231,214),width=3)
        for x,y in [(48,78),(112,146),(62,210)]:
            d.rounded_rectangle((x-13,y-12,x+13,y+12),radius=5,outline=(158,231,214),width=3)
        d.text((21,262),"Mermaid Studio",fill="white")
        d.text((21,285),"Diagram editor",fill=(184,213,209))
    im.save(name,"BMP")