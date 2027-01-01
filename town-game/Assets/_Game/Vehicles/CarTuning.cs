using UnityEngine;

namespace TownGame
{
    /// <summary>车辆参数资源。游戏运行时修改也会保留，方便边开边调手感。</summary>
    [CreateAssetMenu(menuName = "小镇/车辆参数", fileName = "CarTuning")]
    public class CarTuning : ScriptableObject
    {
        public CarSettings settings = new CarSettings();
    }
}
