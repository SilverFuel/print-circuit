// Local demonstration only. Never mixed with data from the printer connections.
function sampleFleet() {
  const palette=['#52bafb','#f05256','#faa762','#ffd359','#f4f2ed','#7969e6','#6b463a',null,'#252630','#39be8b','#ff7f9c','#b7bec6'];
  const jobs=[
    ['H3C','Atlas','printing','Modular desk tray',58,76,124,214,9,0],
    ['H2C','Orion','printing','Enclosure · Front panel',82,34,329,401,4,3],
    ['H2S','Luna','paused','Filament guide',36,113,76,211,4,1],
    ['P3C','Nova','printing','Gear assembly',21,152,44,208,7,5],
    ['X1C','Carbon','finished','Cable clips',100,0,86,86,4,4],
    ['A2L','Aurora','printing','Drawer insert',71,48,287,405,4,7],
    ['A2L','Comet','idle',null,null,null,null,null,4,3],
    ['A2L','Vega','printing','Tool organizer',44,53,67,152,4,9],
    ['A2L','Neptune','failed','Camera mount',63,0,126,200,4,2],
    ['P1P','Phoenix','finished','Mounting bracket',100,0,132,132,0,2],
    ['P1P','Echo','unknown',null,null,null,null,null,0,8,'unseen']
  ];
  const devices=jobs.map(([model,name,state,job,percent,minutes,layer,layers,n,offset,connection='live'],i)=>{
    const active=['printing','paused'].includes(state);
    const slots=Array.from({length:n},(_,j)=>{
      const color=palette[(offset+j)%palette.length];
      return {number:j+1,empty:!color,color,material:color?(j===2?'PETG':'PLA'):null,tag:color?'sample'+i+'-'+j:null,
        ...(color&&i!==3?{nozzleMin:j===2?230:200,nozzleMax:j===2?255:225}:{}),
        remaining:color?86-(j*17+i*5)%75:null,active:active&&j===(i===0?5:1)};
    });
    const heat=(current,target)=>({current,target});
    return {id:'example'+i,model,name,state,job,percent,minutes,layer,layers,
      location:['North bench','North bench','East wall','East wall','East wall','Rack A · 1','Rack A · 2','Rack A · 3','Rack A · 4','South bench','South bench'][i],
      connection,age:connection==='live'?3000:null,lifetimeHours:connection==='live'?328+i*103:null,lifetimeAt:Date.now(),
      nozzle:active?heat(i===5?196:i===7?228:220,220):heat(26,0),bed:active?heat(55,55):heat(25,0),
      sampleMean:i===5?198.2:i===7?226.4:219.6,
      chamber:i<5?heat(active?35:24,0):heat(null,null),tool:i===0?'T6':null,speed:active?'Standard':null,
      fault:i===2?'Filament runout':i===8?'Print failed':null,
      faultDetail:i===8?'Nozzle blocked. Check the hotend in Bambu Studio.':null,
      fans:active?{Part:12,Auxiliary:5,Chamber:7}:null,
      units:n?[{name:n===9?'AMS 3H':n===7?'AMS 3P':'AMS 1',temperature:31,humidity:n===9?null:28,zones:n===9?[{name:'Z1',humidity:33},{name:'Z2',humidity:28}]:[],slots}]:[]};
  });
  return {devices,enabled:true,sample:true};
}
