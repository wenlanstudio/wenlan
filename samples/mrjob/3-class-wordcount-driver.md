---
title: 词频统计 WordCount（完整类档）
mr-job:
  name: WordCount
  scaffold: class
  mode: unit
  types:
    in: LongWritable, Text
    map-out: Text, IntWritable
    out: Text, IntWritable
  combine: reduce
  input: data/bigdata.txt
  output: out/wordcount
  golden:
    path: out/wordcount/part-r-00000
    content: "a\t3\nb\t2\nc\t1"
    compare: sorted-lines
  asserts:
    - kind=match-output
    - kind=check-file path=out/wordcount/part-r-00000
---

# 词频统计（完整类写法）

这一份与 `2-class-wordcount.md` 相比多了一个 `java driver` 片段。每个阶段块里贴的是**完整类**
（`public class XxxMapper extends Mapper<…>` 顶格写），而不是方法体。

骨架仍然负责：类外的 import 清单（学生写重了也合法）、驱动类的类壳和 `main` 签名。
类名契约：`{name}Mapper` / `{name}Reducer` / `{name}Combiner` / `{name}Partitioner`
——驱动按约定名装配，所以类名不能改。

`class` 档的 `types` 可以整个省略：类型已经写在学生代码的泛型里，引擎能从代码读回来。
这里保留它是为了和 `body` 档对照，`body` 档的 `types` 是必填的。

```bash demo
hdfs dfs -ls /
```

```file=data/bigdata.txt
a
a b
a b c
```

## Mapper 完整类

```java map
import java.util.StringTokenizer;

import org.apache.hadoop.io.IntWritable;
import org.apache.hadoop.io.LongWritable;
import org.apache.hadoop.io.Text;
import org.apache.hadoop.mapreduce.Mapper;

public class WordCountMapper extends Mapper<LongWritable, Text, Text, IntWritable> {
    private final Text word = new Text();
    private final IntWritable one = new IntWritable(1);

    @Override
    protected void map(LongWritable key, Text value, Context context) throws IOException, InterruptedException {
        StringTokenizer itr = new StringTokenizer(value.toString());
        while (itr.hasMoreTokens()) {
            word.set(itr.nextToken());
            context.write(word, one);
        }
    }
}
```

## Reducer 完整类

```java reduce
import org.apache.hadoop.io.IntWritable;
import org.apache.hadoop.io.Text;
import org.apache.hadoop.mapreduce.Reducer;

public class WordCountReducer extends Reducer<Text, IntWritable, Text, IntWritable> {
    @Override
    protected void reduce(Text key, Iterable<IntWritable> values, Context context) throws IOException, InterruptedException {
        int sum = 0;
        for (IntWritable val : values) {
            sum += val.get();
        }
        context.write(key, new IntWritable(sum));
    }
}
```

## 驱动：自己写 main 方法体（java driver 片段）

不写 `java driver` 片段时（见 `2-class-wordcount.md`），驱动由骨架生成：`WordCountMain` 里
`setMapperClass(WordCountMapper.class)`、`setReducerClass(WordCountReducer.class)`、
`setCombinerClass(WordCountReducer.class)` 全部自动装配。

写了 `java driver` 片段，驱动就由学生自己配。片段的内容是 **main 方法体**（不是完整类），
骨架只提供类壳和 `main` 签名：

```java driver
Configuration conf = new Configuration();
Job job = Job.getInstance(conf);
job.setJarByClass(WordCountMain.class);
job.setMapperClass(WordCountMapper.class);
job.setReducerClass(WordCountReducer.class);
job.waitForCompletion(true);
```

## 预期输出

```text demo
a	3
b	2
c	1
```

核对关：断言卡里 `match-output` 与 `check-file` 都应打 ✓。
