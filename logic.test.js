const {test}=require('node:test'), assert=require('node:assert/strict');const {metres,ranked,routeHazards}=require('./logic');
test('distance',()=>assert.equal(metres({lat:0,lng:0},{lat:0,lng:0}),0));
test('risk and fixed exclusion',()=>{const r=ranked([{id:1,lat:0,lng:0,sev:4,count:3,status:'Reported'},{id:2,lat:0,lng:.0001,sev:1,count:1,status:'Reported'},{id:3,lat:0,lng:0,sev:5,count:5,status:'Fixed'}]);assert.equal(r[0].risk,69);assert.equal(r[2].risk,0);assert.equal(routeHazards([[0,-.01],[0,.01]],r).hazards.length,2);});
