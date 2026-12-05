'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs');
const {nativeTest}=require('./support/native.cjs');
const tx=fs.readFileSync('firmware/shared/odyssey-sd-1631-transfer.cpp','utf8');
const reader=tx.slice(tx.indexOf('static constexpr uint32_t ODYSSEY_SD_BLE_READ_CACHE_BYTES'),tx.indexOf('static uint8_t readSelected('));
test('real cached PCM reader packs cache boundaries and repairs exact bytes without extra heap or open files',()=>{
 const result=nativeTest(`
#include <cstdint>
#include <cstring>
#include <algorithm>
#include <atomic>
#include <cassert>
#include <cstdio>
#include <cerrno>
#include <sys/stat.h>
#include <unistd.h>
#define SYNAP_C3_SD_COMPRESSED_SYNC 1
std::atomic<uint32_t> connectionGeneration{1};
uint32_t selectedSessionToken=7,selectedSessionConnection=1,selectedFileSize=0;
char selectedPath[]="/synap/test.WAV",diskPath[]="/tmp/synap-pcm-XXXXXX";
unsigned guards=0,openFiles=0;bool failRead=false,ready=true;
struct OdysseySdGuard {OdysseySdGuard(){assert(guards++==0);}~OdysseySdGuard(){--guards;}explicit operator bool()const{return true;}};
bool safeWavPath(const char*p){return !strcmp(p,selectedPath);}bool storageReady(){return ready;}
bool fullPath(const char*,char*p,size_t n){snprintf(p,n,"%s",diskPath);return true;}
bool odysseySdReadTimeoutQuarantined(){return false;}
void patchVirtualWavHeader(uint8_t*,size_t,uint32_t,uint32_t){}
enum :uint8_t{OK=0,BAD_COMMAND=2,NO_SD=3,IO_ERROR=7,FILE_UNAVAILABLE=11};
FILE* trackedOpen(const char*p,const char*m){assert(!openFiles);FILE*f=fopen(p,m);if(f)++openFiles;return f;}
int trackedClose(FILE*f){assert(openFiles==1);--openFiles;return fclose(f);}
size_t trackedRead(void*p,size_t a,size_t n,FILE*f){assert(guards==1);assert(a*n<=512);if(failRead){errno=EIO;return 0;}return fread(p,a,n,f);}
#define fopen trackedOpen
#define fclose trackedClose
#define fread trackedRead
${reader}
#undef fopen
#undef fclose
#undef fread
int main(){
 assert(sdBleReadWindowRequests==0 && sdBleReadMtuFallbacks==0 && sdBleReadFailureOffset==0);
 const int fd=mkstemp(diskPath);assert(fd>=0);FILE*f=fdopen(fd,"wb");assert(f);
 selectedFileSize=5*4096+29;
 for(uint32_t i=0;i<selectedFileSize;i++)assert(fputc(uint8_t(i*7),f)!=EOF);
 assert(fclose(f)==0);
 unsigned packets=0;
 for(uint32_t offset=0;offset<selectedFileSize;){
  uint8_t bytes[482];memset(bytes,0xa5,sizeof(bytes));uint32_t total=0;size_t size=0;
  assert(readWavPacket(selectedPath,offset,total,bytes+1,size)==OK);
  assert(total==selectedFileSize);assert(size==std::min(480u,total-offset));
  assert(bytes[0]==0xa5 && bytes[481]==0xa5);assert(!guards && !openFiles);
  for(size_t i=0;i<size;i++)assert(bytes[i+1]==uint8_t((offset+i)*7));
  offset+=size;++packets;
 }
 assert(packets==(selectedFileSize+479)/480);assert(sdBleReadDiskFills==6);
 // Repair a lost packet that straddled a cache boundary after later data.
 for(uint32_t offset:{3840u,8160u,0u,selectedFileSize-11}){
  uint8_t bytes[480];uint32_t total=0;size_t size=0;
  assert(readWavPacket(selectedPath,offset,total,bytes,size)==OK);
  assert(size==std::min(480u,total-offset));
  for(size_t i=0;i<size;i++)assert(bytes[i]==uint8_t((offset+i)*7));
 }
 // Second fill fails after a cached prefix: nothing is publishable.
 uint8_t bytes[480];uint32_t total=0;size_t size=0;
 assert(readWavPacket(selectedPath,0,total,bytes,size)==OK);
 failRead=true;assert(readWavPacket(selectedPath,3840,total,bytes,size)==IO_ERROR);
 assert(size==0);assert(!sdBleReadCache.valid && !guards && !openFiles);
 failRead=false;ready=false;assert(readWavPacket(selectedPath,0,total,bytes,size)==NO_SD);
 ready=true;assert(readWavChunk(selectedPath,0,total,bytes,size,481)==BAD_COMMAND);
 assert(unlink(diskPath)==0);puts("PASS");
}`);
 assert.match(result,/PASS/);
});
