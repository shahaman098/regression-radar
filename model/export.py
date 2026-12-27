import torch,sys,os
from transformers import AutoTokenizer,AutoModel
from onnxruntime.quantization import quantize_dynamic,QuantType
src,out=sys.argv[1:3];os.makedirs(out+'/onnx',exist_ok=True)
tk=AutoTokenizer.from_pretrained(src);m=AutoModel.from_pretrained(src,attn_implementation='eager').eval()
class W(torch.nn.Module):
    def __init__(s,m):super().__init__();s.m=m
    def forward(s,input_ids,attention_mask,token_type_ids):return s.m(input_ids=input_ids,attention_mask=attention_mask,token_type_ids=token_type_ids).last_hidden_state
x=tk(['hello world','a second longer sentence here'],padding=True,return_tensors='pt');ax={0:'b',1:'s'}
torch.onnx.export(W(m),(x['input_ids'],x['attention_mask'],x['token_type_ids']),out+'/model.onnx',input_names=['input_ids','attention_mask','token_type_ids'],output_names=['last_hidden_state'],dynamic_axes={k:ax for k in['input_ids','attention_mask','token_type_ids','last_hidden_state']},opset_version=17,dynamo=False)
quantize_dynamic(out+'/model.onnx',out+'/onnx/model_quantized.onnx',weight_type=QuantType.QInt8)
tk.save_pretrained(out);m.config.save_pretrained(out);os.remove(out+'/model.onnx')
print({f:os.path.getsize(os.path.join(out,f)) for f in os.listdir(out) if os.path.isfile(os.path.join(out,f))},os.path.getsize(out+'/onnx/model_quantized.onnx'))
