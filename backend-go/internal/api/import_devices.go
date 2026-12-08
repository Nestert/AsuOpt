package api

import (
 "bytes"
 "database/sql"
 "encoding/csv"
 "fmt"
 "io"
 "net/http"
 "strconv"
 "strings"

 "github.com/Nestert/AsuOpt/backend-go/internal/auth"
)

type importDeviceField struct{key,header string; clean bool}

var kipCSVFields=[]importDeviceField{
 {"unitArea","Участок",true},
 {"section","Секция",true},
 {"manufacturer","Производитель",true},
 {"article","Артикул",true},
 {"measureUnit","Ед. измерения",true},
 {"scale","Шкала",true},
 {"note","Примечание",true},
 {"docLink","Ссылка на документацию",true},
 {"responsibilityZone","Зона отв.",true},
 {"connectionScheme","Схема подключения",true},
 {"power","Питание",true},
 {"plc","PLC",true},
 {"exVersion","Ex-исполнение",true},
 {"environmentCharacteristics","Характеристика среды, физическое состояние, температура, давление, расход, Dn, плотность, содержание агрессивных примесей регулирование и пр.)",true},
 {"signalPurpose","Назначение сигнала: предупредительный, аварийный",true},
 {"controlPoints","Количество точек контроля",false},
 {"completeness","Комплектность",true},
 {"measuringLimits","Пределы измерений и нормальное значение параметра",true},
}

var zraCSVFields=[]importDeviceField{
 {"unitArea","Участок",true},
 {"designType","Конструктивное исполнение",true},
 {"valveType","Тип арматуры (запорная/ Регулирующая)",true},
 {"actuatorType","Тип привода",true},
 {"pipePosition","Позиция трубы",true},
 {"nominalDiameter","Условный диаметр трубы DN",true},
 {"pressureRating","Условное давление рабочей среды PN, бар",true},
 {"pipeMaterial","Материал трубы",true},
 {"medium","Среда",true},
 {"positionSensor","Датчик положения",true},
 {"solenoidType","Тип пневмораспределителя",true},
 {"emergencyPosition","Положение при аварийном отключении (НЗ/НО/БИ)",true},
 {"controlPanel","ШПУ",false},
 {"airConsumption","Расход воздуха на 1 операцию, л.",false},
 {"connectionSize","Ø и резьба пневмоприсоединения",false},
 {"fittingsCount","Кол-во ответных фитингов",false},
 {"tubeDiameter","Ø пневмотрубки, мм",false},
 {"limitSwitchType","Тип концевого выключателя",false},
 {"positionerType","Тип позиционера",false},
 {"deviceDescription","Описание устройства",false},
 {"category","Категория",false},
 {"plc","PLC",false},
 {"exVersion","Ex-исполнение",false},
 {"operation","Операция",false},
 {"note","Примечание",false},
}

func(s Server) importKip(w http.ResponseWriter,r *http.Request,u auth.User){s.importDevices(w,r,u,"kip")}
func(s Server) importZra(w http.ResponseWriter,r *http.Request,u auth.User){s.importDevices(w,r,u,"zra")}
func(s Server) importDevices(w http.ResponseWriter,r *http.Request,u auth.User,kind string){
 if !importAdmin(w,u)||!s.allowWrite(w){return}
 pid:=int64(1)
 if v:=r.URL.Query().Get("projectId");v!=""{n,e:=strconv.ParseInt(v,10,64);if e!=nil||n<=0{projectValidation(w);return};pid=n}
 raw,mapping,ok:=s.importCSVPayload(w,r);if !ok{return}
 s.importDeviceCSV(w,r,kind,pid,raw,mapping)
}
func(s Server) importDeviceCSV(w http.ResponseWriter,r *http.Request,kind string,pid int64,raw []byte,mapping map[string]string){
 fail:=func(status int,msg string){writeJSON(w,status,map[string]any{"success":false,"message":msg})}
 reader:=csv.NewReader(bytes.NewReader(raw));reader.FieldsPerRecord=-1
 headers,e:=reader.Read();if e!=nil&&e!=io.EOF{fail(400,"Некорректный CSV");return}
 ctx:=r.Context();tx,e:=s.DB.BeginTx(ctx,nil);if e!=nil{fail(500,"Ошибка при импорте");return};defer tx.Rollback()
 table,label,fields:="kips","КИП",kipCSVFields
 if kind=="zra"{table,label,fields="zras","ЗРА",zraCSVFields}
 count:=0;stamp:=nowSQL()
 for{
  row,e:=reader.Read();if e==io.EOF{break};if e!=nil{fail(400,"Некорректный CSV");return}
  vals:=map[string]string{};for i,v:=range row{if i<len(headers){vals[headers[i]]=v}}
  get:=func(key string,fallbacks ...string)string{if col:=mapping[key];col!=""{if v,ok:=vals[col];ok{return v}};for _,col:=range fallbacks{if v,ok:=vals[col];ok{return v}};return ""}
  clean:=func(v string)string{return strings.Join(strings.Fields(v)," ")}
  pos,typ,desc:=clean(get("posDesignation","Позиционное обозначение ОТХ","Позиционное обозначение ОАС\n (ТЕМП)")),clean(get("deviceType","Тип прибора")),clean(get("description","Описание"))
  if kind=="zra"{pos=clean(get("posDesignation","Позиция запорной арматуры"));typ=clean(get("deviceType","Конструктивное исполнение"));desc=clean(get("description","Описание (ТЕМП)"));if typ==""{typ="Запорная арматура"}}
  if pos==""||typ==""{continue}
  related:=map[string]any{"createdAt":stamp,"updatedAt":stamp}
  for _,f:=range fields{
   v:=get(f.key,f.header)
   if f.clean{v=clean(v)}
   if f.key=="valveType"&&v==""{v="Неизвестный"}
   if f.key=="controlPoints"||f.key=="fittingsCount"{
    if f.key=="controlPoints"{v=strings.Join(strings.Fields(v),"")}else{v=strings.TrimSpace(v)}
    if v==""{v="0"}
    n,err:=strconv.ParseInt(v,10,32);if err!=nil||n<0{fail(400,"Некорректное количество");return};related[f.key]=n
   }else{related[f.key]=v}
  }
  var id int64
  err:=tx.QueryRowContext(ctx,"SELECT id FROM device_references WHERE posDesignation=? AND project_id=? ORDER BY id LIMIT 1",pos,pid).Scan(&id)
  if err==sql.ErrNoRows{id,err=insertReferenceFields(tx,r,"device_references",map[string]any{"posDesignation":pos,"deviceType":typ,"description":desc,"project_id":pid,"createdAt":stamp,"updatedAt":stamp})}
  if err!=nil{fail(500,"Ошибка при импорте");return}
  var existing int
  err=tx.QueryRowContext(ctx,"SELECT 1 FROM "+table+" WHERE deviceReferenceId=? LIMIT 1",id).Scan(&existing)
  if err==nil{continue};if err!=sql.ErrNoRows{fail(500,"Ошибка при импорте");return}
  related["deviceReferenceId"]=id
  if _,err=insertReferenceFields(tx,r,table,related);err!=nil{fail(500,"Ошибка при импорте");return}
  count++
 }
 if tx.Commit()!=nil{fail(500,"Ошибка при импорте");return}
 writeJSON(w,200,map[string]any{"success":true,"message":fmt.Sprintf("Успешно импортировано %d записей %s",count,label),"count":count})
}
