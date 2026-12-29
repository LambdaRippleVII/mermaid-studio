#[cfg(not(windows))]
pub fn windows_integration(_: &str) -> Result<String,String> { Err("仅支持 Windows".into()) }

#[cfg(windows)]
pub use win::windows_integration;

#[cfg(windows)]
mod win {
    use std::{ffi::c_void, ptr::{null,null_mut}, sync::Mutex};
    type Key = isize;
    type Result<T> = std::result::Result<T,String>;
    const USER: Key = -2147483647;
    const CLASSES: Key = -2147483648;
    const PROG: &str = "MermaidStudio.MMD";
    const NEW: &str = r"Software\Classes\.mmd\ShellNew";
    const MARKER: &str = "MermaidStudioOwner";
    static LOCK: Mutex<()> = Mutex::new(());
    #[link(name="advapi32")]
    extern "system" {
        fn RegOpenKeyExW(root:Key,path:*const u16,flags:u32,access:u32,key:*mut Key)->u32;
        fn RegCreateKeyExW(root:Key,path:*const u16,res:u32,class:*mut u16,flags:u32,access:u32,attrs:*const c_void,key:*mut Key,disp:*mut u32)->u32;
        fn RegCloseKey(key:Key)->u32;
        fn RegQueryValueExW(key:Key,name:*const u16,res:*mut u32,kind:*mut u32,data:*mut u8,len:*mut u32)->u32;
        fn RegSetValueExW(key:Key,name:*const u16,res:u32,kind:u32,data:*const u8,len:u32)->u32;
        fn RegDeleteValueW(key:Key,name:*const u16)->u32;
    }
    #[link(name="shell32")]
    extern "system" {
        fn SHChangeNotify(event:i32,flags:u32,a:*const c_void,b:*const c_void);
        fn ShellExecuteW(hwnd:isize,op:*const u16,file:*const u16,args:*const u16,dir:*const u16,show:i32)->isize;
    }
    fn wide(s:&str)->Vec<u16>{s.encode_utf16().chain(Some(0)).collect()}
    fn check(code:u32)->Result<()>{if code==0 {Ok(())}else{Err(format!("注册表操作失败：{code}"))}}
    struct Handle(Key);
    impl Drop for Handle { fn drop(&mut self){unsafe{RegCloseKey(self.0);}} }
    fn open(root:Key,path:&str,write:bool)->Result<Option<Handle>>{
        let mut k=0;
        let rc=unsafe{RegOpenKeyExW(root,wide(path).as_ptr(),0,if write{3}else{1},&mut k)};
        if rc==2 || rc==3 {return Ok(None)}
        check(rc)?;Ok(Some(Handle(k)))
    }
    fn create(path:&str)->Result<(Handle,bool)>{
        let(mut k,mut disp)=(0,0);
        check(unsafe{RegCreateKeyExW(USER,wide(path).as_ptr(),0,null_mut(),0,3,null(),&mut k,&mut disp)})?;
        Ok((Handle(k),disp==1))
    }
    impl Handle {
        fn read(&self,name:&str)->Result<Option<String>>{
            let mut data=vec![0u16;32768];let mut len=65536;let mut kind=0;
            let rc=unsafe{RegQueryValueExW(self.0,wide(name).as_ptr(),null_mut(),&mut kind,data.as_mut_ptr().cast(),&mut len)};
            if rc==2{return Ok(None)} check(rc)?;
            if kind!=1 || len%2!=0 {return Err("已存在其他类型的注册表值，未覆盖".into())}
            Ok(Some(String::from_utf16_lossy(&data[..len as usize/2]).trim_end_matches(char::from(0)).to_owned()))
        }
        fn set(&self,name:&str,value:&str)->Result<()>{
            if let Some(old)=self.read(name)?{
                if old==value{return Ok(())} return Err("已存在不同配置，未覆盖".into())
            }
            let data=wide(value);
            check(unsafe{RegSetValueExW(self.0,wide(name).as_ptr(),0,1,data.as_ptr().cast(),(data.len()*2) as u32)})
        }
        fn remove(&self,name:&str)->Result<()>{check(unsafe{RegDeleteValueW(self.0,wide(name).as_ptr())})}
    }
    fn register()->Result<()>{
        let path=std::env::current_exe().map_err(|e|e.to_string())?;
        let exe=path.to_str().ok_or("程序路径无效")?;
        let command=format!(r#""{exe}" "%1""#);
        let base=r"Software\Classes\MermaidStudio.MMD";
        let cmd=r"Software\Classes\MermaidStudio.MMD\shell\open\command";
        create(cmd)?.0.set("",&command)?;
        create(base)?.0.set("","Mermaid 图表")?;
        create(r"Software\Classes\.mmd\OpenWithProgids")?.0.set(PROG,"")?;
        let caps=r"Software\MermaidStudio\Capabilities";
        create(caps)?.0.set("ApplicationName","Mermaid Studio")?;
        create(caps)?.0.set("ApplicationDescription","Mermaid 图表编辑器")?;
        create(r"Software\MermaidStudio\Capabilities\FileAssociations")?.0.set(".mmd",PROG)?;
        create(r"Software\RegisteredApplications")?.0.set("Mermaid Studio",caps)?;
        Ok(())
    }
    pub fn windows_integration(action:&str)->Result<String>{
        let _lock=LOCK.lock().map_err(|_|"设置繁忙")?;
        let result=match action{
            "defaults"=>{
                register()?;
                let rc=unsafe{ShellExecuteW(0,null(),wide("ms-settings:defaultapps").as_ptr(),null(),null(),1)};
                if rc<=32{return Err("已注册，请手动打开 Windows 默认应用设置".into())}
                "已注册可选程序，请在默认应用设置中搜索 .mmd 并选择 Mermaid Studio。"
            }
            "add"=>{
                if let Some(existing)=open(CLASSES,r".mmd\ShellNew",false)? {
                    if existing.read(MARKER)?.as_deref()!=Some(PROG){return Err("已有其他新建菜单配置，未覆盖。".into())}
                }
                register()?;
                if open(CLASSES,".mmd",false)?.map(|k|k.read("")).transpose()?.flatten().is_none(){
                    create(r"Software\Classes\.mmd")?.0.set("",PROG)?;
                }
                let (key,created)=create(NEW)?;
                if !created && key.read(MARKER)?.as_deref()!=Some(PROG){return Err("已有其他新建菜单配置，未覆盖。".into())}
                for other in ["Data","FileName","Command","Handler"] {
                    if key.read(other)?.is_some(){return Err("新建菜单包含其他配置，未覆盖。".into())}
                }
                key.set(MARKER,PROG)?;key.set("NullFile","")?;
                "已添加 .mmd 新建项。如未显示，请刷新资源管理器。"
            }
            "remove"=>{
                let Some(key)=open(USER,NEW,true)? else{return Ok("未安装新建项".into())};
                if key.read(MARKER)?.as_deref()!=Some(PROG){return Err("非本程序创建的新建项，未移除。".into())}
                if let Some(v)=key.read("NullFile")?{
                    if !v.is_empty(){return Err("新建项已被修改，未移除。".into())}
                    key.remove("NullFile")?;
                }
                "已移除 .mmd 新建项，打开方式不变。"
            }
            _=>return Err("未知的系统设置操作".into()),
        };
        unsafe{SHChangeNotify(0x08000000,0,null(),null())};
        Ok(result.into())
    }
}
