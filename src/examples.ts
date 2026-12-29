export const examples = {
  '控制系统架构': [
    'flowchart TD', '  subgraph input[输入处理层]', '    CAN[接收 CAN 报文] --> Check{协议有效？}', '    Remote[读取遥控器] --> Deadzone[死区与通道映射]', '    Check -->|是| Route[指令分类]', '  end',
    '  subgraph control[控制仲裁层]', '    Route --> Vote[选择控制源]', '    Deadzone --> Vote', '    Vote --> Limit[执行安全限幅]', '  end',
    '  subgraph params[参数管理]', '    Load[读取配置] --> Validate[合法性校验] --> Snapshot[生成参数快照]', '  end',
    '  subgraph motion[运动执行层]', '    Limit --> Plan[轨迹规划] --> Drive[电机驱动]', '    Snapshot -.约束.-> Plan', '  end',
    '  subgraph logs[诊断与日志]', '    Check -->|否| Alarm[记录异常]', '    Alarm --> Buffer[日志缓冲] --> Report[状态上报]', '    Drive -.反馈.-> Buffer', '  end'
  ],
  '审批流程': ['flowchart LR','  A[提交申请] --> B{审核通过？}', '  B -->|是| C[归档]','  B -->|否| D[修订]', '  D --> A'],
  '登录时序': ['sequenceDiagram','  participant U as 用户','  participant S as 服务端','  U->>S: 提交登录信息','  S-->>U: 返回会话'],
  '订单实体': ['erDiagram','  CUSTOMER ||--o{ ORDER : places','  ORDER ||--|{ ITEM : contains'],
  '发布计划': ['gantt','  title 发布计划','  dateFormat YYYY-MM-DD','  section 研发','  开发 :a, 2026-12-01, 5d','  测试 :after a, 3d'],
  '文档状态': ['stateDiagram-v2','  [*] --> 草稿','  草稿 --> 审核','  审核 --> 发布','  发布 --> [*]'],
  '图形接口': ['classDiagram','  class Shape {','    +draw()','  }','  Shape <|-- Circle','  Shape <|-- Rectangle'],
  '工作分布': ['pie title 工作分布','  "开发" : 55','  "测试" : 25','  "设计" : 20']
} as const
