'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs');
const {nativeTest}=require('./support/native.cjs');
const tx=fs.readFileSync('firmware/shared/odyssey-sd-1631-transfer.cpp','utf8');
const sender=tx.slice(tx.indexOf('static void streamSdWindow('),tx.indexOf('static void worker(void*)'));
for (const sdTarget of [0,1]) test(`PCM read/pacing scheduler preserves payload and spacing (SD target=${sdTarget})`,()=>{
 const result=nativeTest(`
#include <cstdint>
#include <cstring>
#include <algorithm>
#include <atomic>
#include <vector>
#include <cassert>
#include <cstdio>
#include <cerrno>
#define SYNAP_C3_SD_COMPRESSED_SYNC ${sdTarget}
using TickType_t=uint32_t;
uint32_t now=0,readMs=0,notifyMs=0;bool disconnectOnRead=false,recordOnWait=false;
TickType_t xTaskGetTickCount(){return now;}
int sdBleReadMtuFallbacks=0;namespace OdysseyWifi {bool busy(){return false;}}
struct Request {uint32_t connection=1,id=7,offset=0,sessionToken=9;bool compact=true;uint8_t operation=31,credits=8,paceMs=10;char path[64]{};};
std::atomic<uint32_t> connectionGeneration{1};std::atomic<bool> deviceConnected{true},streamingEnabled{false},odysseyRecording{false};
std::atomic<uint16_t> attValueCapacity{514};bool sleepPending=false,quarantined=false,failRead=false;
uint32_t selectedSessionToken=9,selectedSessionConnection=1,selectedFileSize=44+1600*8+6;
char selectedPath[]="/synap/test.WAV";
int sdBleReadWindowRequests=0,sdBleReadFailureOffset=0,sdBleReadLastRequestedOffset=0,sdBleReadFailureStep=0,sdBleReadFailureErrno=5;
enum {OK=0,BAD_COMMAND=2,IO_ERROR=7,FILE_UNAVAILABLE=11};
bool otaBusy(){return false;}void vTaskDelay(TickType_t n){now+=n;if(recordOnWait)odysseyRecording=true;}TickType_t pdMS_TO_TICKS(int n){return n;}
void put32le(uint8_t*p,uint32_t n){for(int i=0;i<4;i++)p[i]=uint8_t(n>>(8*i));}
uint32_t u32(const std::vector<uint8_t>&p,int i){return uint32_t(p[i])|(uint32_t(p[i+1])<<8)|(uint32_t(p[i+2])<<16)|(uint32_t(p[i+3])<<24);}
void noteSdMediaFault(int,int,int){}void odysseySdMarkVfsFailure(){quarantined=true;}void invalidateBleReadCache(){}
std::vector<std::vector<uint8_t>> packets;std::vector<uint32_t> times;
bool streamCharacteristic=true;
void notifySdWindow(const Request&r,uint8_t kind,uint8_t error,uint32_t total,uint32_t offset,const uint8_t*p=nullptr,size_t n=0){
 std::vector<uint8_t>b(16+n);b[0]=0xcc;b[1]=1;b[2]=kind;b[3]=error;put32le(b.data()+4,r.id);put32le(b.data()+8,total);put32le(b.data()+12,offset);if(n)memcpy(b.data()+16,p,n);packets.push_back(b);times.push_back(now);now+=notifyMs;
}
uint8_t readSelected(const char*,uint32_t offset,uint32_t&total,uint8_t*p,size_t&n){
 now+=readMs;if(disconnectOnRead)deviceConnected=false;
 if(failRead)return IO_ERROR;
 total=selectedFileSize;n=std::min(size_t(480),size_t(total-offset));
 for(size_t i=0;i<n;i++)p[i]=uint8_t((offset+i)*7);
 return OK;
}
${sender}
void reset(){packets.clear();times.clear();now=0;notifyMs=0;deviceConnected=true;odysseyRecording=false;disconnectOnRead=false;recordOnWait=false;failRead=false;}
void verify(const Request&r){
 assert(packets.size()==size_t(r.credits)+1);assert(u32(packets.back(),12)==r.offset+r.credits*480);
 for(size_t i=0;i<r.credits;i++){
  assert(packets[i].size()==496);assert(u32(packets[i],12)==r.offset+i*480);
  for(int j=0;j<480;j++)assert(packets[i][16+j]==uint8_t((r.offset+i*480+j)*7));
  if(i)assert(uint32_t(times[i]-times[i-1])>=r.paceMs+notifyMs);
 }
}
int main(){
 Request r;
 for(uint32_t latency:{0u,3u,18u}) {
  reset();readMs=latency;streamSdWindow(r);verify(r);
  const uint32_t expected=SYNAP_C3_SD_COMPRESSED_SYNC
    ?latency+7*std::max(10u,latency)+10:8*latency+90;
  assert(now==expected);
 }
 // Notify itself can be slow. Never accumulate a schedule debt and burst.
 reset();readMs=3;notifyMs=14;streamSdWindow(r);verify(r);
 reset();readMs=3;now=UINT32_MAX-14;streamSdWindow(r);verify(r);
 // Legacy opcodes keep their exact waits and six/explicit credit counts.
 for(uint8_t op:{12,30}) {
  reset();readMs=3;r.operation=op;streamSdWindow(r);
  const uint32_t count=op==12?6:8,pace=op==12?20:15;
  assert(now==count*3+(count+1)*pace);assert(packets.size()==count+1);
 }
 r.operation=31;
 reset();readMs=3;r.offset=selectedFileSize-17;streamSdWindow(r);
 assert(packets.size()==2);assert(packets[0].size()==33);assert(u32(packets.back(),12)==selectedFileSize);
 r.offset=0;
 reset();disconnectOnRead=true;streamSdWindow(r);assert(packets.empty());
 reset();recordOnWait=true;streamSdWindow(r);assert(packets.size()==1);
 reset();failRead=true;streamSdWindow(r);assert(quarantined);assert(packets.size()==1);assert(packets[0][3]==IO_ERROR);
 reset();r.sessionToken=99;streamSdWindow(r);assert(packets.size()==1);assert(packets[0][3]==FILE_UNAVAILABLE);
 puts("PASS");
}`);
 assert.match(result,/PASS/);
});
