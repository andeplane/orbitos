// An ordinary, editable workspace. There is no special handling of these IDs in the engine.
export const seed = {version:1, objects:[
  {id:'survey', type:'document', title:'Aurora field notes',
   body:'We’re tracking the northern lights from the coast of Tromsø. The clearest observations so far came from the western edge of the fjord.',
   refs:['sky','outlook','check']},
  {id:'plan', type:'document', title:'Night shift brief',
   body:'Check the latest forecast before setting up. Start the camera on the west ridge and keep the lens clear between exposures.',
   refs:['outlook','sky','kit']},
  {id:'guide', type:'document', title:'Getting started',
   body:'1. Open Aurora field notes. Edit the observation window, then open Night shift brief. Both show the same note.\n\n2. Select Tasks and run Capture Linux details. The Linux kernel supplies the result. You can inspect the task and its saved output here.\n\n3. Press F3 to search objects and commands. Choose a command to see and edit its arguments. Every change goes through the same interface.\n\n4. Open Terminal and try uname -a, then orbit object.get \'{"id":"sky"}\'. Use System to export a backup before moving to a different browser.',
   refs:['probe','machine']},
  {id:'sky',type:'table',title:'Sky readings',body:'Sample observations in local time.',
   rows:[{Time:'19:00','Cloud cover':68,'Kp index':3.2},{Time:'20:00','Cloud cover':54,'Kp index':3.5},{Time:'21:00','Cloud cover':42,'Kp index':4.1},{Time:'22:00','Cloud cover':26,'Kp index':4.5},{Time:'23:00','Cloud cover':18,'Kp index':5.1},{Time:'00:00','Cloud cover':24,'Kp index':4.9},{Time:'01:00','Cloud cover':12,'Kp index':5.4}]},
  {id:'outlook',type:'note',title:'Observation window',
   body:'Best visibility between 23:00 and 01:00. Look northwest over the water, away from the lights of the city.'},
  {id:'kit',type:'record',title:'Camera setup',fields:{Lens:'24 mm',Aperture:'f/2.8',ISO:1600,Exposure:'5 seconds'}},
  {id:'check',type:'task',title:'Review linked observations',body:'Collect the latest sky readings and check which documents use the forecast.',steps:[
    {name:'object.get',args:{id:'sky'}},{name:'object.backlinks',args:{id:'outlook'}}],refs:['sky','outlook']},
  {id:'probe',type:'task',title:'Capture Linux details',body:'Query the guest kernel and save the result in the linked note.',refs:['machine'],
    steps:[{name:'linux.info'},{name:'linux.capture',args:{id:'machine'}}]},
  {id:'machine',type:'note',title:'Machine report',body:'Run Capture Linux details to fill in this note.'},
  {id:'hello',type:'note',title:'station.sh',fields:{language:'sh'},body:'# Read live data from your workspace.\nset -eu\necho "Running on $(uname -sm)"\necho "The current observation window"\norbit object.get \'{"id":"outlook"}\'\n'}
]}
