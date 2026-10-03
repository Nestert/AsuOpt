#!/usr/bin/env node
// Run installed, packaged dependencies and assets without opening a database.
const path=require('node:path');
const release=process.argv[2];
if(!release){console.error('Usage: node check_runtime.cjs /absolute/release');process.exitCode=1;}
else {
 const {runtimeDependencies}=require(path.resolve(release,'server/dist/services/ServerReadiness.js'));
 runtimeDependencies().then(checks=>{const ready=checks.every(check=>check.ready);console.log(JSON.stringify({ready,checks}));if(!ready)process.exitCode=1;}).catch(()=>{console.error('Packaged runtime check failed');process.exitCode=1;});
}
