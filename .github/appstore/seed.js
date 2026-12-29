// Fictional demo data for the App Store screenshots. Only ever run against the
// throwaway database created by .github/workflows/appstore-screenshots.yml.
const r=p=>require(process.cwd()+'/'+p); r('node_modules/sucrase/register'); r('src/database');
const m=n=>r('src/app/models/'+n).default; const U=m('User'),T=m('Task'),O=m('Offering'),M=m('Message'),C=m('ChatMessage');
U.sequelize.options.logging=false;
const at=(d,h,mi=0)=>{const x=new Date();x.setDate(x.getDate()+d);x.setHours(h,mi,0,0);return x};
const steps=(...a)=>a.map(([description,complete],i)=>({id:i+1,description,complete:!!complete,order:i}));
(async()=>{
 const u=(user_name,first_name,last_name,x={})=>U.create({email:user_name+'@exemplo.com',user_name,first_name,last_name,password:'demo-local-123',points:0,locale:'pt-BR',...x});
 const me=await u('marina','Marina','Alves',{points:140,occupation:'Arquiteta',bio:'Organizo a casa, a obra e as aulas de violão por aqui.'});
 const ana=await u('ana','Ana','Souza',{points:210,occupation:'Professora de violão',bio:'Aulas para quem está começando.'});
 const leo=await u('leo','Leo','Martins',{points:95,occupation:'Eletricista'});
 const bia=await u('bia','Bia','Rocha',{points:60,occupation:'Fotógrafa'});
 const caio=await u('caio','Caio','Lima',{points:35,occupation:'Estudante'});
 for(const p of [ana,leo,bia,caio]){await me.addFollowing(p);await p.addFollowing(me)}
 const t=(q,w,name,x)=>T.create({requester_id:q.id,requester_email:q.email,assignee_id:w.id,assignee_email:w.email,name,points:10,start_date:at(0,8),...x,status_bar:x.sub_task_list?Math.round(100*x.sub_task_list.filter(s=>s.complete).length/x.sub_task_list.length):0});
 await t(ana,me,'Exercícios de violão da semana',{description:'Escala pentatônica e troca de acordes. 15 minutos por dia.',due_date:at(3,18),initiated_at:at(0,9),sub_task_list:steps(['Aquecimento',1],['Escala pentatônica',1],['Troca de F para C'])});
 await t(bia,me,'Escolher as fotos do álbum',{description:'Separe as 20 favoritas da pasta que mandei.',due_date:at(5,12),sub_task_list:steps(['Ver a pasta',1],['Marcar as favoritas'])});
 await t(caio,me,'Revisar o trabalho de história',{description:'Só a introdução e a conclusão.',due_date:at(6,20),sub_task_list:[]});
 await t(me,leo,'Trocar a tomada da cozinha',{description:'A que fica ao lado da geladeira.',due_date:at(1,17),initiated_at:at(0,9),confirm_photo:true,approval_required:true,sub_task_list:steps(['Desligar o disjuntor',1],['Trocar a tomada',1],['Testar com um aparelho'])});
 await t(me,caio,'Compras da semana',{description:'O pão é o italiano de sempre.',due_date:at(2,11),sub_task_list:steps(['Frutas e verduras',1],['Pão italiano'],['Café'],['Leite'])});
 await t(me,ana,'Mandar a lista de músicas',{description:'Para a apresentação de janeiro.',due_date:at(4,18),sub_task_list:[]});
 const o=(c,name,description,price,x={})=>O.create({creator_id:c.id,name,description,price,tenure:1,confirm_photo_option:0,display_in_profile:true,...x});
 await o(me,'Consultoria de decoração','Uma hora por vídeo, com lista de compras no fim.',120,{sub_task_list:steps(['Enviar fotos do ambiente'],['Conversa por vídeo'],['Receber a lista'])});
 await o(me,'Planta baixa simples','Desenho de um cômodo com medidas.',200,{sub_task_list:steps(['Enviar as medidas'],['Aprovar o desenho'])});
 await o(ana,'Aula de violão','Aula individual para iniciantes, 50 minutos.',80,{sub_task_list:steps(['Combinar o horário'])});
 await o(leo,'Instalação de tomada','Troca ou instalação, com teste no fim.',89.9,{confirm_photo_option:1,sub_task_list:steps(['Mandar foto do local'],['Combinar o horário'])});
 await o(bia,'Ensaio de fotos ao ar livre','Uma hora de ensaio e 20 fotos editadas.',250,{sub_task_list:steps(['Escolher o lugar'])});
 let k=0; const chat=async(p,lines)=>{k++;await M.create({chat_id:k,user_email:me.email,worker_email:p.email,user_id:me.id,worker_id:p.id,messaged_at:String(Date.now()-k*3e6)});let i=0;for(const [mine,body] of lines){const d=new Date(Date.now()-k*3e6-(lines.length-i++)*7e4);await C.create({chat_id:k,sender_email:mine?me.email:p.email,recipient_email:mine?p.email:me.email,body,read_at:d,createdAt:d,updatedAt:d},{silent:true})}};
 await chat(leo,[[1,'Oi, Leo! Conseguiu ver a tomada da cozinha?'],[0,'Vi sim. Já comprei a peça, custou R$ 18.'],[1,'Ótimo! Pode trocar amanhã de manhã?'],[0,'Posso. Chego às 9h e mando a foto quando terminar.'],[1,'Perfeito. Já deixei tudo na tarefa 👍'],[0,'Combinado!']]);
 await chat(ana,[[0,'Como foram os exercícios desta semana?'],[1,'Faltou só a troca de F para C 🎸']]);
 await chat(bia,[[0,'As fotos já estão na pasta!']]);
 console.log('ok');process.exit(0)})().catch(e=>{console.log(e.message);process.exit(1)});
