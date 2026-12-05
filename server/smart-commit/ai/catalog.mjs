// Local AI · catálogo de modelos e do runtime (llama.cpp), com versões fixas e SHA-256 conferidos.
// Para atualizar: troque a tag/arquivo, confira o SHA-256 publicado (GitHub: campo "digest" do asset;
// Hugging Face: "lfs.oid" em /api/models/<repo>/tree/main) e rode os testes com o modelo de verdade.

// llama.cpp: builds oficiais de github.com/ggml-org/llama.cpp. Variantes por plataforma.
export const RUNTIME_TAG='b12612';
const GH=`https://github.com/ggml-org/llama.cpp/releases/download/${RUNTIME_TAG}/`;
export const RUNTIME_VARIANTS=[
 {id:'linux-x64-cpu',platform:'linux',arch:'x64',accel:'cpu',files:[{name:`llama-${RUNTIME_TAG}-bin-ubuntu-x64.tar.gz`,size:23184955,sha256:'ffee61db59a653939755d59a77cd6ed5463a93834e38ac7ebc77ee7d2edac1cd'}]},
 {id:'linux-x64-vulkan',platform:'linux',arch:'x64',accel:'vulkan',files:[{name:`llama-${RUNTIME_TAG}-bin-ubuntu-vulkan-x64.tar.gz`,size:36863620,sha256:'ec910c1bfad3137b224c12ccbda04fc734b4d72143b554d55e16af804e7b9d67'}]},
 {id:'linux-arm64-cpu',platform:'linux',arch:'arm64',accel:'cpu',files:[{name:`llama-${RUNTIME_TAG}-bin-ubuntu-arm64.tar.gz`,size:18727580,sha256:'b5b0f65a1be408213b0034a9e594728c712778212f190e944258d35dfb4b1083'}]},
 {id:'linux-arm64-vulkan',platform:'linux',arch:'arm64',accel:'vulkan',files:[{name:`llama-${RUNTIME_TAG}-bin-ubuntu-vulkan-arm64.tar.gz`,size:29844244,sha256:'00b254e1f3effc8582022d11fc2c4692245a713489e20e7e7eaefbfbc41d6c7b'}]},
 {id:'win-x64-cpu',platform:'win32',arch:'x64',accel:'cpu',files:[{name:`llama-${RUNTIME_TAG}-bin-win-cpu-x64.zip`,size:25009181,sha256:'e2ad7937e34163704834385562c8e1a83c68741d5e04f5b926f329e21eb19363'}]},
 {id:'win-x64-vulkan',platform:'win32',arch:'x64',accel:'vulkan',files:[{name:`llama-${RUNTIME_TAG}-bin-win-vulkan-x64.zip`,size:38849945,sha256:'86dacf15ccece0e36a68c6d0b9dd0d5e5d07c4d6029d78b13e1a9ce2b62d37c8'}]},
 {id:'win-x64-cuda',platform:'win32',arch:'x64',accel:'cuda',files:[{name:`llama-${RUNTIME_TAG}-bin-win-cuda-12.4-x64.zip`,size:357939047,sha256:'18dc97e0271b4fcbc368aee581ada90d50f9f64d25b0ca1b62661ec51ce324f3'},{name:'cudart-llama-bin-win-cuda-12.4-x64.zip',size:391443627,sha256:'8c79a9b226de4b3cacfd1f83d24f962d0773be79f1e7b75c6af4ded7e32ae1d6'}]},
 {id:'win-arm64-cpu',platform:'win32',arch:'arm64',accel:'cpu',files:[{name:`llama-${RUNTIME_TAG}-bin-win-cpu-arm64.zip`,size:13126768,sha256:'7af40e9530051c7ad4e7c6c5199fdf4a40a10ff698ea75dad71bafe82f1d05b1'}]},
 {id:'mac-arm64-metal',platform:'darwin',arch:'arm64',accel:'metal',files:[{name:`llama-${RUNTIME_TAG}-bin-macos-arm64.tar.gz`,size:16576663,sha256:'3915d444c511720b6fa3ec70de218975f9d3b1a63e218b2956d8baebc2b18c54'}]},
 {id:'mac-x64-cpu',platform:'darwin',arch:'x64',accel:'cpu',files:[{name:`llama-${RUNTIME_TAG}-bin-macos-x64.tar.gz`,size:12362415,sha256:'3784dcd8da2b46644f5d3c79257f152f300838b4dacaa29af4b41318865eafab'}]},
].map(v=>({...v,files:v.files.map(f=>({...f,url:GH+f.name})),size:v.files.reduce((s,f)=>s+f.size,0)}));
export const variantsFor=(platform=process.platform,arch=process.arch)=>RUNTIME_VARIANTS.filter(v=>v.platform===platform&&v.arch===arch);

// Modelos. capabilities: messages (mensagens), classification (tipo do commit), grouping (agrupamento).
// status: stable (testado com o Briar), experimental, unavailable (não roda nesta versão).
export const MODELS=[
 {id:'deterministic',name:'Deterministic',provider:'none',params:null,format:null,quant:null,size:0,memory:0,context:null,
  capabilities:['messages','classification','grouping'],license:'MIT',licenseUrl:'https://github.com/JoaoManieri/projeto-briar/blob/main/LICENSE',status:'stable',source:null,
  description:'rules'},
 {id:'t5-small-commitbench',name:'T5-small CommitBench',provider:'onnx',params:'60M',format:'safetensors',quant:'FP32',size:242000000,memory:600*1024*1024,context:512,
  capabilities:['messages'],license:'apache-2.0',licenseUrl:'https://huggingface.co/thealper2/t5-small-commitbench',status:'unavailable',unavailable:'needs-onnx',
  source:'https://huggingface.co/thealper2/t5-small-commitbench',revision:'d17f8b367741834411f2ad160c3a2438f9e2a92f',description:'t5'},
 {id:'qwen2.5-coder-0.5b',name:'Qwen2.5-Coder 0.5B Instruct',provider:'llama',params:'0.5B',format:'GGUF',quant:'Q4_K_M',size:491400064,memory:Math.round(0.95*1024**3),context:32768,
  file:'qwen2.5-coder-0.5b-instruct-q4_k_m.gguf',sha256:'1d9614638d18024d0fbb36575a15f1302a3adf044df10345688ec4f6e1c4ff32',
  url:'https://huggingface.co/Qwen/Qwen2.5-Coder-0.5B-Instruct-GGUF/resolve/ebb2015119c907b064c512bf053e945850b5875f/qwen2.5-coder-0.5b-instruct-q4_k_m.gguf',
  capabilities:['messages','classification'],license:'apache-2.0',licenseUrl:'https://huggingface.co/Qwen/Qwen2.5-Coder-0.5B-Instruct-GGUF/blob/main/LICENSE',status:'experimental',
  source:'https://huggingface.co/Qwen/Qwen2.5-Coder-0.5B-Instruct-GGUF',description:'qwen-0.5b'},
 {id:'qwen2.5-coder-1.5b',name:'Qwen2.5-Coder 1.5B Instruct',provider:'llama',params:'1.5B',format:'GGUF',quant:'Q4_K_M',size:1117320768,memory:Math.round(1.9*1024**3),context:32768,
  file:'qwen2.5-coder-1.5b-instruct-q4_k_m.gguf',sha256:'cc324af070c2ecbfd324a30884d2f951a7ff756aba85cb811a6ec436933bb046',
  url:'https://huggingface.co/Qwen/Qwen2.5-Coder-1.5B-Instruct-GGUF/resolve/f86cb2c1fa58255f8052cc32aeede1b7482d4361/qwen2.5-coder-1.5b-instruct-q4_k_m.gguf',
  capabilities:['messages','classification','grouping'],license:'apache-2.0',licenseUrl:'https://huggingface.co/Qwen/Qwen2.5-Coder-1.5B-Instruct-GGUF/blob/main/LICENSE',status:'experimental',
  source:'https://huggingface.co/Qwen/Qwen2.5-Coder-1.5B-Instruct-GGUF',description:'qwen-1.5b'},
];
export const modelById=id=>MODELS.find(m=>m.id===id)||null;
