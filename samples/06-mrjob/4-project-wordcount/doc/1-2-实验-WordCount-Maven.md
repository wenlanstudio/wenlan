---
title: 词频统计 WordCount（讲义物化 Maven 工程）
mr:
  name: WordCount
  build: maven
  entry: WordCountMain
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

# 词频统计（讲义物化 Maven 工程）

这一篇和 `1-1-实验-WordCount.md` 用同一份 `code/` 工程，但代码不再放在外部目录：
`build: maven` 会把下面这些 `file=` 围栏原样物化进本次作业的沙箱，拼成一个完整
的 Maven 工程，再调用 Maven 构建、提交。

运行前先在「偏好设置 → 代码执行」填写 `MAVEN_HOME`（Maven 安装目录），留空则使用系统
`MAVEN_HOME` 或 `PATH` 中的 `mvn`。引擎只跑固定 goal
`mvn -B -DskipTests package dependency:build-classpath`。注意 Maven 会按自身生命周期运行 pom
中绑定到这些阶段的插件（包括 exec 类插件），所以只对可信讲义开启这个模式。

> Maven 档与 `projectDir` / `requires` 互斥：工程只有讲义围栏这一个来源，避免「编译的到底是哪份代码」没有唯一答案。

## pom.xml

```xml file=pom.xml
<?xml version="1.0" encoding="UTF-8"?>
<project xmlns="http://maven.apache.org/POM/4.0.0"
         xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance"
         xsi:schemaLocation="http://maven.apache.org/POM/4.0.0 http://maven.apache.org/xsd/maven-4.0.0.xsd">
  <modelVersion>4.0.0</modelVersion>
  <groupId>com.zhangsan.hadoop</groupId>
  <artifactId>wordcount</artifactId>
  <version>1.0-SNAPSHOT</version>
  <properties>
    <maven.compiler.source>8</maven.compiler.source>
    <maven.compiler.target>8</maven.compiler.target>
    <project.build.sourceEncoding>UTF-8</project.build.sourceEncoding>
  </properties>
  <dependencies>
    <dependency>
      <groupId>org.apache.hadoop</groupId>
      <artifactId>hadoop-client</artifactId>
      <version>3.1.3</version>
    </dependency>
  </dependencies>
</project>
```

## WordCountMapper

```java file=src/main/java/com/zhangsan/hadoop/WordCountMapper.java
package com.zhangsan.hadoop;

import java.io.IOException;

import org.apache.hadoop.io.IntWritable;
import org.apache.hadoop.io.LongWritable;
import org.apache.hadoop.io.Text;
import org.apache.hadoop.mapreduce.Mapper;

public class WordCountMapper extends Mapper<LongWritable, Text, Text, IntWritable> {
    private final Text word = new Text();
    private final IntWritable one = new IntWritable(1);

    @Override
    protected void map(LongWritable key, Text value, Context context) throws IOException, InterruptedException {
        for (String w : value.toString().split("\\s+")) {
            if (w.isEmpty()) continue;
            word.set(w);
            context.write(word, one);
        }
    }
}
```

## WordCountReducer

```java file=src/main/java/com/zhangsan/hadoop/WordCountReducer.java
package com.zhangsan.hadoop;

import java.io.IOException;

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

## WordCountMain

```java file=src/main/java/com/zhangsan/hadoop/WordCountMain.java
package com.zhangsan.hadoop;

import org.apache.hadoop.conf.Configuration;
import org.apache.hadoop.fs.Path;
import org.apache.hadoop.io.IntWritable;
import org.apache.hadoop.io.Text;
import org.apache.hadoop.mapreduce.Job;
import org.apache.hadoop.mapreduce.lib.input.FileInputFormat;
import org.apache.hadoop.mapreduce.lib.output.FileOutputFormat;

public class WordCountMain {
    public static void main(String[] args) throws Exception {
        Configuration conf = new Configuration();
        Job job = Job.getInstance(conf, "wordcount");

        job.setJarByClass(WordCountMain.class);
        job.setMapperClass(WordCountMapper.class);
        job.setReducerClass(WordCountReducer.class);
        job.setCombinerClass(WordCountReducer.class);

        job.setMapOutputKeyClass(Text.class);
        job.setMapOutputValueClass(IntWritable.class);
        job.setOutputKeyClass(Text.class);
        job.setOutputValueClass(IntWritable.class);

        FileInputFormat.setInputPaths(job, new Path(args[0]));
        FileOutputFormat.setOutputPath(job, new Path(args[1]));

        System.exit(job.waitForCompletion(true) ? 0 : 1);
    }
}
```

## 输入数据

```file=data/bigdata.txt
a
a b
a b c
```

## 预期输出

```text demo
a	3
b	2
c	1
```

点「运行整份作业」后，RunReport 的 `artifacts.workdir` 里会留下本次物化的 Maven 工程与
`target/` 产物，`job` 字段照常带回本地提交的输出与计数器。
